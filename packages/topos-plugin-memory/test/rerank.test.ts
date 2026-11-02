import { afterEach, describe, expect, it, vi } from 'vitest';
import { recallMemories } from '@/recall.js';
import type { MemoryRecord, MemoryRepository } from '@/types.js';

function record(
  id: string,
  text: string,
  recall: MemoryRecord['recall'] = 'relevant',
): MemoryRecord {
  return {
    id,
    text,
    recall,
    scope: 'user',
    revision: 1,
    tags: [],
    source: 'user',
    createdAt: 1,
    updatedAt: 1,
  };
}
const records = [
  record('a', '部署部署部署'),
  record('b', '部署测试'),
  record('c', '用户约定', 'always'),
];
function options() {
  return {
    repository: {
      list: async (scope: string) => (scope === 'user' ? records : []),
    } as unknown as MemoryRepository,
    query: '部署',
    runId: 'r',
    turnId: 't',
  };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('记忆重排', () => {
  it('在预算选择前重排，always 仍优先，事件保存最终正文', async () => {
    const rerank = vi.fn(async () => [0.1, 0.9]);
    const result = await recallMemories({ ...options(), reranker: { rerank } });
    expect(rerank).toHaveBeenCalledWith(
      '部署',
      ['部署部署部署', '部署测试'],
      expect.any(AbortSignal),
    );
    expect(result.candidates.map((x) => x.record.id)).toEqual(['c', 'b', 'a']);
    expect(result.payload.records.find((x) => x.id === 'b')?.reasons).toContain('rerank');
    expect(result.event.payload.text).toBe(result.payload.text);
  });
  it('失败时完整保留原有排序，不把原始异常写进日志', async () => {
    const base = await recallMemories(options());
    const result = await recallMemories({
      ...options(),
      reranker: {
        rerank: async () => {
          throw new Error('secret');
        },
      },
    });
    expect(result.candidates).toEqual(base.candidates);
    expect(result.payload.fallback).toEqual(['rerank-failed']);
  });
  it('超时会取消请求并按原排序继续', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const pending = recallMemories({
      ...options(),
      rerankTimeoutMs: 10,
      reranker: {
        rerank: async (_query, _texts, current) => {
          signal = current;
          return new Promise(() => {});
        },
      },
    });
    await vi.advanceTimersByTimeAsync(10);
    expect((await pending).payload.fallback).toEqual(['rerank-timeout']);
    expect(signal?.aborted).toBe(true);
  });
  it.each([[1], [NaN, 1], [Infinity, 0]])('无效分数整体降级：%j', async (...scores) => {
    const result = await recallMemories({ ...options(), reranker: { rerank: async () => scores } });
    expect(result.payload.fallback).toEqual(['rerank-failed']);
  });
});

it('运行取消立即中止重排，不伪装成检索降级', async () => {
  const controller = new AbortController();
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  let requestSignal: AbortSignal | undefined;
  const pending = recallMemories({
    ...options(),
    signal: controller.signal,
    reranker: {
      rerank: async (_query, _texts, signal) => {
        requestSignal = signal;
        started();
        return new Promise(() => {});
      },
    },
  });
  await ready;
  controller.abort(new Error('stopped'));
  await expect(pending).rejects.toThrow('stopped');
  expect(requestSignal?.aborted).toBe(true);
});

it('精确标识命中不被重排分数压过，预算先采用高优先记录', async () => {
  const ranked = await recallMemories({
    ...options(),
    query: '部署 a',
    budgetTokens: 40,
    reranker: { rerank: async () => [0.1, 0.9] },
  });
  expect(ranked.candidates.map((x) => x.record.id)).toEqual(['c', 'a', 'b']);
  expect(ranked.selected.map((x) => x.record.id)).toEqual(['c']);
});

it('预算只容得下一条相关记录时使用重排之后的顺序', async () => {
  const base = {
    ...options(),
    repository: {
      list: async (scope: string) => (scope === 'user' ? records.slice(0, 2) : []),
    } as unknown as MemoryRepository,
    budgetTokens: 38,
  };
  const lexical = await recallMemories(base);
  const ranked = await recallMemories({ ...base, reranker: { rerank: async () => [0.1, 0.9] } });
  expect(lexical.selected.map((x) => x.record.id)).toEqual(['a']);
  expect(ranked.selected.map((x) => x.record.id)).toEqual(['b']);
});

it('未配置、空查询和只有一条候选时不发请求', async () => {
  const rerank = vi.fn(async () => []);
  await recallMemories({ ...options(), query: '', reranker: { rerank } });
  await recallMemories({ ...options(), query: '测试', reranker: { rerank } });
  expect(rerank).not.toHaveBeenCalled();
  const baseline = await recallMemories(options());
  expect(baseline.payload.fallback).toEqual([]);
  expect(baseline.candidates.map((x) => x.record.id)).toEqual(['c', 'a', 'b']);
});
