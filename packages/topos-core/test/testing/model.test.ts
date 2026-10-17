import { describe, expect, it } from 'vitest';

import {
  collectEvents,
  collectTelemetry,
  completion,
  createFakeTransport,
  messagesOf,
  recordingSleep,
  textStep,
  toolStep,
  truncatedStep,
  usage,
  userMessage,
} from '@/testing/index';
import type { TransportContext, TransportRequest } from '@/model/types';

const request = {} as TransportRequest;
const signal = { attempt: 1 } as unknown as TransportContext;

async function drain(stream: AsyncIterable<unknown>): Promise<unknown[]> {
  const chunks: unknown[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return chunks;
}

describe('createFakeTransport', () => {
  it('流式：按脚本逐块吐出，每次尝试消费脚本的下一项，用尽后重复最后一项', async () => {
    const transport = createFakeTransport({
      attempts: [textStep('第一次'), textStep('第二次')],
    });

    const first = await drain(transport.stream?.(request, signal) as AsyncIterable<unknown>);
    const second = await drain(transport.stream?.(request, signal) as AsyncIterable<unknown>);
    const third = await drain(transport.stream?.(request, signal) as AsyncIterable<unknown>);

    expect(first).toContainEqual({ type: 'text_delta', text: '第一次' });
    expect(second).toContainEqual({ type: 'text_delta', text: '第二次' });
    expect(third).toEqual(second);
    expect(transport.requests).toHaveLength(3);
  });

  it('吐完分块后抛出脚本里的错误：流中途断开靠它复现', async () => {
    const boom = new Error('断流');
    const transport = createFakeTransport({
      attempts: [{ chunks: [{ type: 'text_delta', text: 'a' }], throws: boom }],
    });
    const seen: unknown[] = [];

    await expect(
      (async () => {
        for await (const chunk of transport.stream?.(request, signal) as AsyncIterable<unknown>) {
          seen.push(chunk);
        }
      })(),
    ).rejects.toBe(boom);
    expect(seen).toEqual([{ type: 'text_delta', text: 'a' }]);
  });

  it('observe 在每块之后被回调，带块序号', async () => {
    const indexes: number[] = [];
    const transport = createFakeTransport({
      attempts: [{ chunks: textStep('x').chunks ?? [], observe: (i) => indexes.push(i) }],
    });

    await drain(transport.stream?.(request, signal) as AsyncIterable<unknown>);

    expect(indexes).toEqual([0, 1, 2, 3]);
  });

  it('streaming:false 时没有 stream；nonStreaming:false 时没有 complete', () => {
    expect(createFakeTransport({ attempts: [], streaming: false }).stream).toBeUndefined();
    expect(createFakeTransport({ attempts: [], nonStreaming: false }).complete).toBeUndefined();
  });

  it('非流式：返回整体响应；脚本是 throws 时抛', async () => {
    const ok = createFakeTransport({ attempts: [completion('整体')] });
    const bad = createFakeTransport({ attempts: [{ throws: 'nope' }] });

    expect(await ok.complete?.(request, signal)).toMatchObject({
      text: '整体',
      stopReason: 'end_turn',
    });
    await expect(bad.complete?.(request, signal) as Promise<unknown>).rejects.toBe('nope');
  });
});

describe('脚本步骤', () => {
  it('textStep 以 end_turn 收尾；toolStep 以 tool_use 收尾并为每个调用给出起止与入参', () => {
    expect(textStep('a').chunks).toContainEqual({ type: 'stop', reason: 'end_turn' });

    const chunks = toolStep([
      { callId: 'c1', name: 'a', input: { x: 1 } },
      { callId: 'c2', name: 'b' },
    ]).chunks;

    expect(chunks).toContainEqual({ type: 'stop', reason: 'tool_use' });
    expect(chunks).toContainEqual({
      type: 'tool_call_input_delta',
      callId: 'c1',
      partialJson: '{"x":1}',
    });
    expect(chunks?.filter((chunk) => chunk.type === 'tool_call_end')).toHaveLength(2);
    expect(
      chunks?.some((chunk) => chunk.type === 'tool_call_input_delta' && chunk.callId === 'c2'),
    ).toBe(false);
  });

  it('truncatedStep 以 max_output_tokens 收尾', () => {
    expect(truncatedStep('半截').chunks).toContainEqual({
      type: 'stop',
      reason: 'max_output_tokens',
    });
  });
});

describe('收集器与记录器', () => {
  it('collectEvents 按通道拼接增量并计数', () => {
    const collector = collectEvents();
    const base = { type: 'message.delta' } as const;

    collector.sink({ ...base, channel: 'assistant', text: 'ab' } as never);
    collector.sink({ ...base, channel: 'assistant', text: 'cd' } as never);
    collector.sink({ ...base, channel: 'thinking', text: 'zz' } as never);

    expect(collector.deliveredText('assistant' as never)).toBe('abcd');
    expect(collector.deltaCount('assistant' as never)).toBe(2);
    expect(collector.deltaCount('thinking' as never)).toBe(1);
  });

  it('collectTelemetry 记下每条上报，last 取最后一条，没有时给空对象', () => {
    const collector = collectTelemetry();
    expect(collector.last()).toEqual({});

    collector.sink({ a: 1 });
    collector.sink({ b: 'x' });

    expect(collector.records).toHaveLength(2);
    expect(collector.last()).toEqual({ b: 'x' });
  });

  it('recordingSleep 只记录退避时长，不真的等', async () => {
    const { sleep, delays } = recordingSleep();

    await sleep(500);
    await sleep(1000);

    expect(delays).toEqual([500, 1000]);
  });

  it('usage 四项俱全且可覆盖', () => {
    expect(usage({ outputTokens: 7 })).toEqual({
      inputTokens: 100,
      outputTokens: 7,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
  });

  it('messagesOf 走真实投影：用户消息进入模型历史', () => {
    const messages = messagesOf([userMessage('你好')]);

    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ role: 'user' });
  });
});
