/**
 * U01 · S3：失败贴出处，模型组只在四类失败、且尚未交付任何分块时换下一个成员。
 */
import { describe, expect, it } from 'vitest';
import { isModelError, type ModelTransport, type TransportRequest } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import { createFailoverTransport, MODEL_FALLBACK_NOTICE_CODE } from '@/model-failover.js';

const request = { model: 'm-a', messages: [], stream: true } as unknown as TransportRequest;

function failing(id: string, error: unknown): ModelTransport & { seen: string[] } {
  const seen: string[] = [];
  return {
    id,
    seen,
    // eslint-disable-next-line require-yield
    async *stream(req) {
      seen.push(req.model);
      throw error;
    },
  };
}

function working(id: string): ModelTransport & { seen: string[] } {
  const seen: string[] = [];
  return {
    id,
    seen,
    async *stream(req) {
      seen.push(req.model);
      yield { type: 'text', text: 'ok' } as never;
    },
  };
}

function midStreamFailure(id: string, error: unknown): ModelTransport {
  return {
    id,
    async *stream() {
      yield { type: 'text', text: '半' } as never;
      throw error;
    },
  };
}

async function drain(transport: ModelTransport) {
  const chunks: unknown[] = [];
  for await (const chunk of transport.stream!(request, { attempt: 1 })) {
    chunks.push(chunk);
  }
  return chunks;
}

const unauthorized = { status: 401, message: 'bad key' };
const notFound = { status: 404, message: 'no model' };

function candidate(key: string, transport: ModelTransport, model = `${key}-model`) {
  return { sourceKey: key, sourceTitle: `来源${key}`, model, transport };
}

describe('模型失败的出处与模型组换源', () => {
  it('单一模型失败时贴上来源快照与模型名，不换源', async () => {
    const transport = createFailoverTransport({
      candidates: [candidate('a', failing('a', unauthorized), 'm-a')],
    });
    const error = await drain(transport).catch((caught: unknown) => caught);
    expect(isModelError(error)).toBe(true);
    expect((error as { origin?: unknown }).origin).toEqual({
      sourceKey: 'a',
      sourceTitle: '来源a',
      model: 'm-a',
    });
  });

  it('密钥无效时换下一个成员、用该成员的模型名，并留一行换源记录', async () => {
    const notices: AgentEvent[] = [];
    const second = working('b');
    const transport = createFailoverTransport({
      candidates: [candidate('a', failing('a', unauthorized)), candidate('b', second)],
      groupTitle: '日常',
      notice: (event) => notices.push(event),
    });
    expect(await drain(transport)).toHaveLength(1);
    expect(second.seen).toEqual(['b-model']);
    expect(notices.map((event) => (event as { code?: string }).code)).toEqual([
      MODEL_FALLBACK_NOTICE_CODE,
    ]);
    // 换过之后本轮一直用新成员。
    await drain(transport);
    expect(second.seen).toEqual(['b-model', 'b-model']);
  });

  it('四类之外的失败（模型不存在）不换源', async () => {
    const second = working('b');
    const transport = createFailoverTransport({
      candidates: [candidate('a', failing('a', notFound)), candidate('b', second)],
      groupTitle: '日常',
    });
    await expect(drain(transport)).rejects.toBeDefined();
    expect(second.seen).toEqual([]);
  });

  it('已经交付了分块的失败不换源（避免同一轮拼出两个来源的回答）', async () => {
    const second = working('b');
    const transport = createFailoverTransport({
      candidates: [candidate('a', midStreamFailure('a', unauthorized)), candidate('b', second)],
      groupTitle: '日常',
    });
    await expect(drain(transport)).rejects.toBeDefined();
    expect(second.seen).toEqual([]);
  });

  it('候选耗尽时出处带组名与依次尝试过的来源和原因', async () => {
    const transport = createFailoverTransport({
      candidates: [
        candidate('a', failing('a', unauthorized)),
        candidate('b', failing('b', { status: 429, message: 'slow down' })),
      ],
      groupTitle: '日常',
    });
    const error = (await drain(transport).catch((caught: unknown) => caught)) as {
      origin?: { sourceKey: string; group?: { title: string; tried: unknown[] } };
    };
    expect(error.origin?.sourceKey).toBe('b');
    expect(error.origin?.group?.title).toBe('日常');
    expect(error.origin?.group?.tried).toHaveLength(2);
  });
});
