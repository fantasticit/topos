/**
 * **模型输出陷入重复时，中止这次生成并自动重试一次。**
 *
 * 用户实测：推理流里「Writing. / Let me write. / Go. / OK.」四句无限打转，
 * 运行一直没有结果；而这一轮既没配输出上限，流一旦开始也没有任何时长限制，
 * 于是它会一直跑到端点自己的上限为止。
 */
import { describe, expect, it } from 'vitest';

import { createModelClient } from '@/model/client';
import { REPETITION_ANSWER_MIN_SPAN } from '@/model/degenerate';
import { isModelError, type ModelStreamChunk, type ModelTransport } from '@/model/types';
import type { AgentEvent } from '@/protocol/events';
import type { SessionEvent } from '@/session/types';

import { collectEvents, createFakeTransport, messagesOf, usage } from './support';

const OBSERVED = 'Writing.\n\nLet me write.\n\nGo.\n\nOK.\n\n';

const HISTORY: readonly SessionEvent[] = [
  { type: 'system.prompt', text: '你是 Topos。' },
  { type: 'user.message', text: '继续写下一页' },
];

const request = { model: 'topos-test-model', messages: messagesOf(HISTORY) };

/** 一条永不结束的循环推理流：不靠检测就永远等不到头。 */
function loopingStream(
  messageId: string,
  closed: { count: number },
): AsyncIterable<ModelStreamChunk> {
  return (async function* () {
    try {
      yield { type: 'message_start', messageId };
      yield { type: 'reasoning_delta', text: '先想一想这一页怎么排。\n\n' };
      for (;;) {
        for (const line of OBSERVED.split(/(?<=\n\n)/)) {
          yield { type: 'reasoning_delta', text: line };
        }
      }
    } finally {
      closed.count += 1;
    }
  })();
}

function healthyChunks(messageId: string): readonly ModelStreamChunk[] {
  return [
    { type: 'message_start', messageId },
    { type: 'reasoning_delta', text: '换个思路：先写标题。' },
    { type: 'text_delta', text: '已写好第 3 页。' },
    { type: 'stop', reason: 'end_turn' },
    { type: 'usage', usage: usage() },
  ];
}

function scripted(attempts: readonly ('loop' | 'ok')[]) {
  const closed = { count: 0 };
  let cursor = 0;
  const transport: ModelTransport = {
    id: 'fake',
    async *stream() {
      const kind = attempts[Math.min(cursor, attempts.length - 1)];
      cursor += 1;
      if (kind === 'loop') {
        yield* loopingStream(`m${String(cursor)}`, closed);
        return;
      }
      yield* healthyChunks(`m${String(cursor)}`);
    },
  };
  return { transport, closed, calls: () => cursor };
}

function typesOf(events: readonly AgentEvent[]): string[] {
  return events.map((event) =>
    event.type === 'message.delta' ? `delta:${event.channel}` : event.type,
  );
}

describe('model/client 退化循环', () => {
  it('循环被认出后中止本次生成、重试一次，结果取自重试', async () => {
    const collector = collectEvents();
    const { transport, closed, calls } = scripted(['loop', 'ok']);

    const outcome = await createModelClient({
      transport,
      events: collector.sink,
      retry: { sleep: async () => undefined },
    }).call(request);

    expect(calls()).toBe(2);
    expect(outcome.attempts).toBe(2);
    expect(outcome.retries.map((retry) => retry.code)).toEqual(['MODEL_DEGENERATE_OUTPUT']);
    expect(outcome.result.reasoning).toBe('换个思路：先写标题。');
    expect(outcome.result.text).toBe('已写好第 3 页。');
    // 上游那条流被关掉了，而不是任它在后台接着吐。
    expect(closed.count).toBe(1);
  });

  it('循环段在重试前收尾，重试的内容另起一段、完整交付，不被旧水位吞掉', async () => {
    const collector = collectEvents();
    const { transport } = scripted(['loop', 'ok']);

    await createModelClient({
      transport,
      events: collector.sink,
      retry: { sleep: async () => undefined },
    }).call(request);

    const types = typesOf(collector.events);
    const end = types.indexOf('message.end');
    const notice = types.indexOf('notice');
    expect(end).toBeGreaterThan(-1);
    expect(notice).toBeGreaterThan(end);
    const after = collector.events.slice(notice + 1);
    const retried = after
      .filter((event) => event.type === 'message.delta' && event.channel === 'reasoning')
      .map((event) => (event as { text: string }).text)
      .join('');
    expect(retried).toBe('换个思路：先写标题。');
    const ids = new Set(
      after
        .filter((event) => event.type === 'message.delta')
        .map((event) => (event as { messageId?: string }).messageId),
    );
    expect(ids).toEqual(new Set(['m2']));
  });

  it('只发一条通知：告警级、带专用码，不与通用的重试通知重复', async () => {
    const collector = collectEvents();
    const { transport } = scripted(['loop', 'ok']);

    await createModelClient({
      transport,
      events: collector.sink,
      retry: { sleep: async () => undefined },
    }).call(request);

    const notices = collector.events.filter((event) => event.type === 'notice');
    expect(notices.map((event) => [event.level, event.code])).toEqual([
      ['warn', 'MODEL_DEGENERATE_OUTPUT'],
    ]);
  });

  it('重试之后仍然循环就终止——只重试一次，不空转', async () => {
    const { transport, calls, closed } = scripted(['loop']);

    const failure = await createModelClient({
      transport,
      retry: { sleep: async () => undefined },
    })
      .call(request)
      .catch((error: unknown) => error);

    expect(isModelError(failure) && failure.code).toBe('MODEL_DEGENERATE_OUTPUT');
    expect(isModelError(failure) && failure.attempts).toBe(2);
    expect(calls()).toBe(2);
    expect(closed.count).toBe(2);
  });

  it('循环出在正文通道同样被认出', async () => {
    const loop = OBSERVED.repeat(Math.ceil((REPETITION_ANSWER_MIN_SPAN * 2) / OBSERVED.length));
    const transport = createFakeTransport({
      attempts: [
        {
          chunks: [
            { type: 'message_start', messageId: 'm1' },
            ...[...loop].map((ch): ModelStreamChunk => ({ type: 'text_delta', text: ch })),
            { type: 'stop', reason: 'end_turn' },
            { type: 'usage', usage: usage() },
          ],
        },
        { chunks: healthyChunks('m2') },
      ],
    });

    const outcome = await createModelClient({
      transport,
      retry: { sleep: async () => undefined },
    }).call(request);

    expect(outcome.retries.map((retry) => retry.code)).toEqual(['MODEL_DEGENERATE_OUTPUT']);
    expect(outcome.result.text).toBe('已写好第 3 页。');
  });
});
