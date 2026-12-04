/**
 * Responses 流事件 → 本包分块。
 *
 * **事件真的经过 SDK 解析**：假 `fetch` 只回 SSE 字节，`client.responses.create` 自己切分、
 * 解析、抛错——这一层要验的正是「SDK 交出来的形状我们接得住」。
 */
import OpenAI from 'openai';
import { describe, expect, it } from 'vitest';

import { createResponsesTranslator, responsesResultOf } from '@/model/openai/responses-events';
import { createFillNoticeGate, createOnceNoticeGate } from '@/model/usage';
import { readModelStream } from '@/model/stream';
import { classifyFailure } from '@/model/retry';
import type { ModelStreamChunk } from '@/model/types';

import { fakeFetch } from './support';

const MODEL = 'm-1';

function clientOf(script: Parameters<typeof fakeFetch>[0]): OpenAI {
  return new OpenAI({
    baseURL: 'http://127.0.0.1:1/v1',
    apiKey: 'sk-fake-responses',
    maxRetries: 0,
    fetch: fakeFetch(script) as unknown as typeof fetch,
  });
}

async function translate(events: readonly unknown[]): Promise<ModelStreamChunk[] | unknown> {
  const stream = await clientOf([{ chunks: events }]).responses.create({
    model: MODEL,
    input: 'x',
    stream: true,
  });
  const translator = createResponsesTranslator({ model: MODEL });
  const chunks: ModelStreamChunk[] = [];
  try {
    for await (const raw of stream) {
      chunks.push(...translator.translate(raw));
    }
    return chunks;
  } catch (error: unknown) {
    return error;
  }
}

let sequence = 0;
function event(type: string, fields: Record<string, unknown>): Record<string, unknown> {
  sequence += 1;
  return { type, sequence_number: sequence, ...fields };
}

const created = event('response.created', {
  response: { id: 'resp_1', object: 'response', status: 'in_progress', output: [] },
});

function usageOf(input = 120, output = 30, cached = 100): Record<string, unknown> {
  return {
    input_tokens: input,
    input_tokens_details: { cached_tokens: cached, cache_write_tokens: 0 },
    output_tokens: output,
    output_tokens_details: { reasoning_tokens: 10 },
    total_tokens: input + output,
  };
}

function completed(output: readonly unknown[] = [], usage = usageOf()): Record<string, unknown> {
  return event('response.completed', {
    response: { id: 'resp_1', object: 'response', status: 'completed', output, usage },
  });
}

function callAdded(itemId: string, callId: string, name: string): Record<string, unknown> {
  return event('response.output_item.added', {
    output_index: 0,
    item: { type: 'function_call', id: itemId, call_id: callId, name, arguments: '' },
  });
}

function argsDelta(itemId: string, delta: string): Record<string, unknown> {
  return event('response.function_call_arguments.delta', {
    item_id: itemId,
    output_index: 0,
    delta,
  });
}

function callDone(itemId: string, callId: string, name: string, args: string) {
  return event('response.output_item.done', {
    output_index: 0,
    item: { type: 'function_call', id: itemId, call_id: callId, name, arguments: args },
  });
}

async function resultOf(events: readonly unknown[]) {
  const chunks = (await translate(events)) as ModelStreamChunk[];
  async function* replay(): AsyncIterable<ModelStreamChunk> {
    yield* chunks;
  }
  return readModelStream(replay());
}

describe('Responses 流事件：正文与终止', () => {
  it('纯文本：created → 开始，文本增量 → 正文，completed → end_turn 与用量', async () => {
    const result = await resultOf([
      created,
      event('response.output_text.delta', { item_id: 'msg_1', output_index: 0, delta: '你' }),
      event('response.output_text.delta', { item_id: 'msg_1', output_index: 0, delta: '好' }),
      completed(),
    ]);

    expect(result.messageId).toBe('resp_1');
    expect(result.text).toBe('你好');
    expect(result.stopReason).toBe('end_turn');
  });

  it('用量四项：缓存命中量计在输入量之内，输入量扣掉命中量', async () => {
    const result = await resultOf([created, completed([], usageOf(120, 30, 100))]);

    expect(result.usage).toEqual({
      inputTokens: 20,
      outputTokens: 30,
      cacheReadTokens: 100,
      cacheWriteTokens: 0,
    });
  });

  it('incomplete：输出上限记截断，内容过滤记拒答', async () => {
    const incomplete = (reason: string) =>
      event('response.incomplete', {
        response: {
          id: 'resp_1',
          status: 'incomplete',
          output: [],
          usage: usageOf(),
          incomplete_details: { reason },
        },
      });

    expect((await resultOf([created, incomplete('max_output_tokens')])).stopReason).toBe(
      'max_output_tokens',
    );
    expect((await resultOf([created, incomplete('content_filter')])).stopReason).toBe('refusal');
  });

  it('推理摘要按段分隔：换段时补一个段落间隔', async () => {
    const summary = (index: number, delta: string) =>
      event('response.reasoning_summary_text.delta', {
        item_id: 'rs_1',
        output_index: 0,
        summary_index: index,
        delta,
      });
    const result = await resultOf([
      created,
      summary(0, '先看'),
      summary(0, '目录'),
      summary(1, '再读文件'),
      completed(),
    ]);

    expect(result.reasoning).toBe('先看目录\n\n再读文件');
  });
});

describe('Responses 流事件：工具调用', () => {
  it('单个调用的参数分片拼回结构化入参，completed 判 tool_use', async () => {
    const result = await resultOf([
      created,
      callAdded('fc_1', 'call_1', 'Read'),
      argsDelta('fc_1', '{"path":'),
      argsDelta('fc_1', '"a.md"}'),
      callDone('fc_1', 'call_1', 'Read', '{"path":"a.md"}'),
      completed(),
    ]);

    expect(result.stopReason).toBe('tool_use');
    expect(result.toolCalls).toEqual([{ callId: 'call_1', name: 'Read', input: { path: 'a.md' } }]);
  });

  it('两个并行调用交错发送参数增量：按 item_id 归到各自的 call_id', async () => {
    const result = await resultOf([
      created,
      callAdded('fc_1', 'call_1', 'Read'),
      callAdded('fc_2', 'call_2', 'Grep'),
      argsDelta('fc_1', '{"path":'),
      argsDelta('fc_2', '{"q":'),
      argsDelta('fc_1', '"a.md"}'),
      argsDelta('fc_2', '"x"}'),
      callDone('fc_1', 'call_1', 'Read', '{"path":"a.md"}'),
      callDone('fc_2', 'call_2', 'Grep', '{"q":"x"}'),
      completed(),
    ]);

    expect(result.toolCalls).toEqual([
      { callId: 'call_1', name: 'Read', input: { path: 'a.md' } },
      { callId: 'call_2', name: 'Grep', input: { q: 'x' } },
    ]);
  });

  it('参数只在 done 里给出时整段补一次', async () => {
    const result = await resultOf([
      created,
      callAdded('fc_1', 'call_1', 'Read'),
      callDone('fc_1', 'call_1', 'Read', '{"path":"b.md"}'),
      completed(),
    ]);

    expect(result.toolCalls).toEqual([{ callId: 'call_1', name: 'Read', input: { path: 'b.md' } }]);
  });
});

describe('Responses 流事件：失败', () => {
  it('response.failed 转成端点错误，server_error 分级为过载且可重试', async () => {
    const error = await translate([
      created,
      event('response.failed', {
        response: {
          id: 'resp_1',
          status: 'failed',
          output: [],
          error: { code: 'server_error', message: '内部错误' },
        },
      }),
    ]);
    const classified = classifyFailure(error);

    expect((error as { code?: string }).code).toBe('server_error');
    expect(classified.category).toBe('overloaded');
    expect(classified.error.retryable).toBe(true);
  });

  it('type 为 error 的事件同样转成端点错误，码原样保留', async () => {
    const error = await translate([
      created,
      event('error', { code: 'rate_limit_exceeded', message: '慢点', param: null }),
    ]);

    expect((error as { code?: string }).code).toBe('rate_limit_exceeded');
    expect(classifyFailure(error).category).toBe('rate-limit');
  });
});

describe('Responses 非流式解析', () => {
  it('output 解析与流式结论一致：文本、工具调用、终止原因、用量', async () => {
    const output = [
      {
        type: 'message',
        id: 'msg_1',
        role: 'assistant',
        status: 'completed',
        content: [{ type: 'output_text', text: '我先读一下', annotations: [] }],
      },
      {
        type: 'function_call',
        id: 'fc_1',
        call_id: 'call_1',
        name: 'Read',
        arguments: '{"path":"a.md"}',
      },
      { type: 'function_call', id: 'fc_2', call_id: 'call_2', name: 'Read', arguments: '{"pa' },
    ];
    const response = await clientOf([
      { json: { id: 'resp_1', object: 'response', status: 'completed', output, usage: usageOf() } },
    ]).responses.create({ model: MODEL, input: 'x' });

    const parsed = responsesResultOf(
      response,
      {},
      { fill: createFillNoticeGate(), cacheScope: createOnceNoticeGate() },
      MODEL,
    );

    expect(parsed).toMatchObject({
      messageId: 'resp_1',
      text: '我先读一下',
      stopReason: 'tool_use',
      usage: { inputTokens: 20, outputTokens: 30, cacheReadTokens: 100, cacheWriteTokens: 0 },
    });
    expect(parsed.toolCalls).toEqual([
      { callId: 'call_1', name: 'Read', input: { path: 'a.md' } },
      { callId: 'call_2', name: 'Read', malformedInput: '{"pa' },
    ]);
  });
});

describe('Responses 加密推理续传', () => {
  const reasoningItem = {
    type: 'reasoning',
    id: 'rs_1',
    summary: [],
    encrypted_content: 'enc-1',
    status: 'completed',
  };
  const expected = {
    wire: 'openai-responses',
    model: MODEL,
    items: [
      { type: 'reasoning', id: 'rs_1', encrypted_content: 'enc-1', summary: [] },
      { type: 'message', phase: 'commentary' },
    ],
  };

  it('流式：reasoning 项与消息 phase 收进续传状态，随结果交出', async () => {
    const result = await resultOf([
      created,
      event('response.output_item.done', { output_index: 0, item: reasoningItem }),
      event('response.output_item.done', {
        output_index: 1,
        item: {
          type: 'message',
          id: 'msg_1',
          role: 'assistant',
          status: 'completed',
          phase: 'commentary',
          content: [],
        },
      }),
      event('response.output_item.done', {
        output_index: 2,
        item: { type: 'reasoning', id: 'rs_2', summary: [], status: 'completed' },
      }),
      completed(),
    ]);

    // 不带加密内容的 reasoning 项（rs_2）不收：store:false 下回放它会被按 id 查找而 400。
    expect(result.reasoningReplay).toEqual(expected);
  });

  it('非流式：同一份续传状态', async () => {
    const output = [
      reasoningItem,
      {
        type: 'message',
        id: 'msg_1',
        role: 'assistant',
        status: 'completed',
        phase: 'commentary',
        content: [{ type: 'output_text', text: '好', annotations: [] }],
      },
    ];
    const response = await clientOf([
      { json: { id: 'resp_1', object: 'response', status: 'completed', output, usage: usageOf() } },
    ]).responses.create({ model: MODEL, input: 'x' });

    const parsed = responsesResultOf(
      response,
      {},
      { fill: createFillNoticeGate(), cacheScope: createOnceNoticeGate() },
      MODEL,
    );

    expect(parsed.reasoningReplay).toEqual(expected);
  });

  it('没有可续传的项时不交出续传状态', async () => {
    const result = await resultOf([created, completed()]);

    expect(result.reasoningReplay).toBeUndefined();
  });
});
