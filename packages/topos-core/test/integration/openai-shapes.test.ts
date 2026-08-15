import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { createModelClient } from '@/model/client';
import {
  CONTEXT_OVERFLOW_PHRASES,
  isContextOverflowMessage,
  translateChunks,
  type UsageObservation,
} from '@/model/index';
import { classifyFailure } from '@/model/retry';
import { ModelError, type ModelStreamChunk, type ModelTransport } from '@/model/types';
import { createFillNoticeGate } from '@/model/usage';

import { messagesOf } from '../model/support';

/**
 * **录制回归**：OpenAI 形状端点的真实响应被钉在 fixture 里，不联网也能跑。
 *
 * 冒烟（`test/smoke/live.test.ts`）只有在配好端点时才跑，于是「端点换了个形态」这件事
 * 平时没有任何东西会发现——直到某次真的要用它。本文件补上那个缺口。
 *
 * fixture 是**真的从端点收下来的**（`TOPOS_SMOKE_RECORD=1` 录的），不是手写的期望值：
 * 手写的期望值只能证明我们记得自己当初怎么想，证明不了端点当初怎么答。
 */
const fixtureDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'endpoint');

function loadFixture<T>(name: string): T {
  return JSON.parse(readFileSync(path.join(fixtureDir, name), 'utf8')) as T;
}

interface RecordedChunk {
  readonly id: string;
  readonly choices: readonly {
    readonly delta?: Record<string, unknown>;
    readonly finish_reason?: string | null;
  }[];
  readonly usage?: Record<string, unknown> | null;
}

const recorded = loadFixture<{ readonly chunks: readonly RecordedChunk[] }>(
  'openai-compat-tool-use.json',
);

/** 录的是一次**完整运行**（两次模型请求）。按消息标识切开，逐次回放。 */
function callsOf(chunks: readonly RecordedChunk[]): readonly (readonly RecordedChunk[])[] {
  const byId = new Map<string, RecordedChunk[]>();
  for (const chunk of chunks) {
    const bucket = byId.get(chunk.id) ?? [];
    bucket.push(chunk);
    byId.set(chunk.id, bucket);
  }
  return [...byId.values()];
}

const calls = callsOf(recorded.chunks);
/** 第一次请求：模型发起工具调用的那一次。 */
const toolCall = calls[0] as readonly RecordedChunk[];

/** 该端点确实不回传缓存写入量（实测）。声明它**只为省掉那条提醒**，补零照样发生。 */
const DECLARED = ['cacheWriteTokens'] as const;

function replay(chunks: readonly RecordedChunk[]): readonly ModelStreamChunk[] {
  return [...translateChunks(chunks, { noticeGate: createFillNoticeGate(DECLARED) })];
}

describe('真端点响应形态的录制回归（OpenAI 形状）', () => {
  it('录到的确实是一次两步运行：发起工具调用的那次，与收下结果后收尾的那次', () => {
    expect(calls).toHaveLength(2);
  });

  it('差异一：调用标识只在首片出现，后续分片只带序号', () => {
    // 这不是推理出来的，是录下来的：第一片有 id 与 name，第二片只有 index 与 arguments。
    const fragments = toolCall
      .flatMap((chunk) => chunk.choices[0]?.delta?.tool_calls ?? [])
      .map((call) => call as Record<string, unknown>);

    expect(fragments.length).toBeGreaterThanOrEqual(2);
    expect(fragments[0]).toMatchObject({ index: 0, type: 'function' });
    expect(typeof fragments[0]?.id).toBe('string');
    // 后续分片一个标识都没有——传输层不自己维护 index → callId 的映射就接不住。
    expect(fragments.slice(1).every((fragment) => fragment.id === undefined)).toBe(true);
  });

  it('回放能一路走到工具调用与四项用量，入参从分片里拼回结构化对象', async () => {
    const transport: ModelTransport = {
      id: 'recorded-openai',
      async *stream(): AsyncIterable<ModelStreamChunk> {
        yield* replay(toolCall);
      },
    };

    const outcome = await createModelClient({ transport }).call({
      model: 'recorded',
      messages: messagesOf([{ type: 'user.message', text: '调用 Probe' }]),
    });

    expect(outcome.result.stopReason).toBe('tool_use');
    expect(outcome.result.toolCalls.map((call) => call.name)).toEqual(['Probe']);
    expect(outcome.result.toolCalls[0]?.input).toEqual({});
    expect(outcome.result.usage.inputTokens).toBeGreaterThan(0);
    expect(outcome.result.usage.outputTokens).toBeGreaterThan(0);
  });

  it('差异二：推理内容走独立字段，且不混进正文', () => {
    const chunks = replay(toolCall);
    const reasoning = chunks.filter((chunk) => chunk.type === 'reasoning_delta');
    const text = chunks.filter((chunk) => chunk.type === 'text_delta');

    // 该模型先出思考再出正文，两者都在同一个 delta 对象里，靠字段名区分。
    expect(reasoning.length).toBeGreaterThan(0);
    expect(reasoning.map((chunk) => (chunk as { text: string }).text).join('')).not.toBe('');
    // 正文频道里一个字的思考都不许有。
    expect(text.map((chunk) => (chunk as { text: string }).text).join('')).not.toContain(
      (reasoning[0] as { text: string }).text,
    );
  });

  it('差异五：用量与终止原因同在最后一条分块上，且缓存命中量确实计在输入量之内', () => {
    const last = toolCall.at(-1) as RecordedChunk;
    const usage = (last.usage ?? {}) as Record<string, number>;
    const details = (usage.prompt_tokens_details ?? {}) as unknown as Record<string, number>;
    const hit = usage.prompt_cache_hit_tokens ?? -1;
    const miss = usage.prompt_cache_miss_tokens ?? -1;

    // 端点自己给了一组可交叉验证的数：命中 + 未命中 = 输入量。
    // 这就是「缓存量计在 prompt_tokens 之内」这条口径的实测证据，
    // 而口径猜错的代价是整份账单错一个数量级。
    expect(hit).toBeGreaterThan(0);
    expect(hit + miss).toBe(usage.prompt_tokens);
    expect(details.cached_tokens).toBe(hit);

    const chunks = replay(toolCall);
    const observed = (chunks.at(-1) as unknown as { readonly usage: Record<string, number> }).usage;

    // 归一之后四项互不重叠：减完的输入量正好等于端点报的"未命中"那部分。
    expect(observed.inputTokens).toBe(miss);
    expect(observed.cacheReadTokens).toBe(hit);
    expect((observed.inputTokens ?? 0) + (observed.cacheReadTokens ?? 0)).toBe(usage.prompt_tokens);
  });

  it('差异五之二：只读先到的那条事件会得到零输出量——那看起来像一次免费调用', () => {
    // 除最后一条外，每条分块的 usage 都是 null：只认第一条 usage 非空的事件也不够，
    // 因为输出量只在终止那一刻才有值。
    const withUsage = toolCall.filter((chunk) => chunk.usage !== null && chunk.usage !== undefined);

    expect(withUsage).toHaveLength(1);
    expect(toolCall.length).toBeGreaterThan(withUsage.length);
    expect((withUsage[0]?.usage as Record<string, number>).completion_tokens).toBeGreaterThan(0);
  });

  it('该端点不回传缓存写入量：一个字都没声明也跑得通，但那一项被如实标成补的', () => {
    // 这条从前断言的是「不声明就报错」。报错拦不住任何错账——它只把一次本已答完的
    // 运行判成失败。真正让「端点不支持」与「这次没写入」可分的是下面这两条：
    // 补零进 `filled`，而端点亲口报的 0 不进。
    const observed: UsageObservation[] = [];
    const chunks = [...translateChunks(toolCall, { onUsage: (o) => observed.push(o) })];
    const usageChunk = chunks.at(-1) as { type: string; fillNotice?: readonly string[] };

    expect(observed.at(-1)?.filled).toEqual(['cacheWriteTokens']);
    // 缓存读取量端点是给了的（且非零），所以它不在补零清单里。
    expect(observed.at(-1)?.usage.cacheReadTokens).toBeGreaterThan(0);
    // 补零发生时宿主要被告知，而不是只有遥测知道。
    expect(usageChunk.type).toBe('usage');
    expect(usageChunk.fillNotice).toEqual(['cacheWriteTokens']);
  });

  it('预先声明省掉的只是提醒，补零记录一项都不少', () => {
    const observed: UsageObservation[] = [];
    const chunks = [
      ...translateChunks(toolCall, {
        noticeGate: createFillNoticeGate(DECLARED),
        onUsage: (o) => observed.push(o),
      }),
    ];
    const usageChunk = chunks.at(-1) as { fillNotice?: readonly string[] };

    // 声明过 → 不再提醒；但 filled 照样如实——否则声明本身就成了一次静默补零。
    expect(usageChunk.fillNotice).toBeUndefined();
    expect(observed.at(-1)?.filled).toEqual(['cacheWriteTokens']);
  });
});

describe('上下文超限的措辞表：按新错误形状重新采集（tasks 4）', () => {
  const errors = loadFixture<{
    readonly cases: readonly {
      readonly case: string;
      readonly status: number;
      readonly body: { readonly error: { readonly message: string; readonly code: string } };
      readonly expectedCategory: string;
    }[];
  }>('openai-compat-errors.json');

  const caseOf = (name: string) => errors.cases.find((item) => item.case === name);

  it('每一条措辞都能被自己的样例命中——表里不许有从未验证过的正则', () => {
    const dead = CONTEXT_OVERFLOW_PHRASES.filter((phrase) => !phrase.pattern.test(phrase.sample));

    expect(dead).toEqual([]);
    expect(CONTEXT_OVERFLOW_PHRASES.every((phrase) => phrase.seenAt.trim() !== '')).toBe(true);
  });

  it('新形状下的超限原文被认出来，且与「模型名写错」共用同一组结构化字段', () => {
    const overflow = caseOf('context-overflow');
    const notFound = caseOf('model-not-found');

    expect(isContextOverflowMessage(overflow?.body.error.message ?? '')).toBe(true);
    // 同一个端点、同一个状态码、同一个 code，只有文案不同：措辞表存在的全部理由。
    expect(overflow?.status).toBe(notFound?.status);
    expect(overflow?.body.error.code).toBe(notFound?.body.error.code);
    expect(isContextOverflowMessage(notFound?.body.error.message ?? '')).toBe(false);
  });

  it('SDK 会在原文前面加上状态码，措辞表必须照样认得出来', () => {
    // SDK 的错误消息是 `<状态码> <端点原文>`，不是原文本身。措辞表若写成锚定开头的
    // 正则，换成 SDK 之后会整表失效——而失效的表不会报错，只会让运行直接终止。
    const overflow = caseOf('context-overflow');

    expect(isContextOverflowMessage(`400 ${overflow?.body.error.message ?? ''}`)).toBe(true);
  });

  it('实测原文经分级后落在各自的类别里', () => {
    for (const item of errors.cases) {
      const failure = classifyFailure(
        new ModelError('ENDPOINT_HTTP', item.body.error.message, { status: item.status }),
      );

      expect(failure.category).toBe(item.expectedCategory);
    }
  });

  it('普通的参数错误不得被误判成超限——那会让它被反复裁剪历史后重发', () => {
    expect(isContextOverflowMessage('messages: field required')).toBe(false);
    expect(isContextOverflowMessage('invalid max_tokens')).toBe(false);
  });
});
