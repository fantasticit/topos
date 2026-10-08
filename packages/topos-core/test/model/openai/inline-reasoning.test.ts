import { replayEvents } from '@/session/replay';
import { readModelStream } from '@/model/stream';
import { expect, it } from 'vitest';
import { translateChunks } from '@/model/openai/chunks';
import { createOpenAITransport } from '@/model/openai/transport';
import type { ModelStreamChunk } from '@/model/types';
import { chunkOf, fakeFetch, wireUsage } from '@/../test/model/openai/support';

function translated(parts: string[]) {
  return [
    ...translateChunks(
      parts.map((content) => chunkOf({ content })),
      { inlineReasoning: true },
    ),
  ];
}
function channel(chunks: ModelStreamChunk[], type: 'text_delta' | 'reasoning_delta') {
  return chunks
    .flatMap((chunk) => (chunk.type === type && 'text' in chunk ? [chunk.text] : []))
    .join('');
}
it('MiniMax思考包装在任意分块边界正确分离，最终正文完整且不含包装标签', () => {
  const raw = '<mm:think>分析日程</mm:think>最终回答';
  for (let cut = 1; cut < raw.length; cut += 1) {
    const chunks = translated([raw.slice(0, cut), raw.slice(cut)]);
    expect(channel(chunks, 'reasoning_delta')).toBe('分析日程');
    expect(channel(chunks, 'text_delta')).toBe('最终回答');
  }
  const chars = translated([...raw]);
  expect(channel(chars, 'reasoning_delta')).toBe('分析日程');
  expect(channel(chars, 'text_delta')).toBe('最终回答');
});
it('普通正文、代码示例和残缺开标签不被误删', () => {
  for (const raw of [
    '普通答复',
    '示例：<mm:think>保留</mm:think>',
    '```xml\n<mm:think>保留</mm:think>\n```',
    '<mm:thi',
  ]) {
    const chunks = translated([...raw]);
    expect(channel(chunks, 'text_delta')).toBe(raw);
    expect(channel(chunks, 'reasoning_delta')).toBe('');
  }
});
it('未闭合思考留在思考通道，工具调用和正常思考字段保留', () => {
  const chunks = [
    ...translateChunks(
      [
        chunkOf({ content: '<mm:think>未完', reasoning_content: '原生思考' }),
        chunkOf(
          { tool_calls: [{ index: 0, id: 'call', function: { name: 'read', arguments: '{}' } }] },
          { finishReason: 'tool_calls' },
        ),
      ],
      { inlineReasoning: true },
    ),
  ];
  expect(channel(chunks, 'text_delta')).toBe('');
  expect(channel(chunks, 'reasoning_delta')).toContain('未完');
  expect(channel(chunks, 'reasoning_delta')).toContain('原生思考');
  expect(chunks.some((chunk) => chunk.type === 'tool_call_end' && chunk.callId === 'call')).toBe(
    true,
  );
});
it('非流式响应同样分离思考，保留工具调用、用量和结束原因', async () => {
  const fetch = fakeFetch([
    {
      json: {
        id: 'response',
        choices: [
          {
            message: {
              content: '<mm:think>思考</mm:think>答复',
              tool_calls: [{ id: 'call', function: { name: 'read', arguments: '{}' } }],
            },
            finish_reason: 'tool_calls',
          },
        ],
        usage: wireUsage(),
      },
    },
  ]);
  const transport = createOpenAITransport({
    baseUrl: 'http://127.0.0.1:1/v1',
    apiKey: '',
    fetch: fetch as unknown as typeof globalThis.fetch,
  });
  const response = await transport.complete!(
    { model: 'MiniMax-M3', messages: [], stream: false },
    { attempt: 1 },
  );
  expect(response.text).toBe('答复');
  expect(response.reasoning).toBe('思考');
  expect(response.toolCalls?.[0]?.callId).toBe('call');
  expect(response.stopReason).toBe('tool_use');
  expect(response.usage).toMatchObject({ outputTokens: 20 });
});

it('真实SDK流式解析将思考事件送入思考通道，聚合后的持久化结果正文不含思考', async () => {
  const fetch = fakeFetch([
    {
      chunks: [
        chunkOf({ content: '<mm:' }),
        chunkOf({ content: 'think>分析' }),
        chunkOf({ content: '</mm:thi' }),
        chunkOf({ content: 'nk>答复' }, { finishReason: 'stop' }),
        { choices: [], usage: wireUsage() },
      ],
    },
  ]);
  const transport = createOpenAITransport({
    baseUrl: 'http://127.0.0.1:1/v1',
    apiKey: '',
    fetch: fetch as unknown as typeof globalThis.fetch,
  });
  const events: { type: string; channel?: string; text?: string }[] = [];
  const result = await readModelStream(
    transport.stream!({ model: 'MiniMax-M3', messages: [], stream: true }, { attempt: 1 }),
    {
      events: (event) => {
        events.push(event);
      },
    },
  );
  expect(result.text).toBe('答复');
  expect(result.reasoning).toBe('分析');
  expect(
    events
      .filter((event) => event.channel === 'answer')
      .map((event) => event.text)
      .join(''),
  ).toBe('答复');
  expect(
    events
      .filter((event) => event.channel === 'reasoning')
      .map((event) => event.text)
      .join(''),
  ).toBe('分析');
});

it('新响应落盘后历史回放仍将思考和最终答复放在各自通道', () => {
  const events = replayEvents([
    { seq: 1, value: { type: 'assistant.message', at: 1, text: '答复', reasoning: '思考' } },
  ]);
  const answer = events
    .filter((event) => event.type === 'message.delta' && event.channel === 'answer')
    .map((event) => ('text' in event ? event.text : ''))
    .join('');
  const thought = events
    .filter((event) => event.type === 'message.delta' && event.channel === 'reasoning')
    .map((event) => ('text' in event ? event.text : ''))
    .join('');
  expect(answer).toBe('答复');
  expect(thought).toBe('思考');
  expect(
    events.some((event) => event.type === 'message.end' && event.channel === 'reasoning'),
  ).toBe(true);
});

it('非MiniMax模型的同名标签仍是普通正文，不误分类', async () => {
  const raw = '<mm:think>示例</mm:think>';
  const chunks = [...translateChunks([chunkOf({ content: raw })])];
  expect(channel(chunks, 'text_delta')).toBe(raw);
  expect(channel(chunks, 'reasoning_delta')).toBe('');
  const fetch = fakeFetch([
    {
      json: { choices: [{ message: { content: raw }, finish_reason: 'stop' }], usage: wireUsage() },
    },
  ]);
  const transport = createOpenAITransport({
    baseUrl: 'http://127.0.0.1:1/v1',
    apiKey: '',
    fetch: fetch as unknown as typeof globalThis.fetch,
  });
  const result = await transport.complete!(
    { model: 'other-model', messages: [], stream: false },
    { attempt: 1 },
  );
  expect(result.text).toBe(raw);
  expect(result.reasoning).toBe('');
});

it('网关同时返回原生和内联相同思考时只交付一次，异文则都保留', () => {
  for (const nativeFirst of [true, false]) {
    const raws = nativeFirst
      ? [chunkOf({ reasoning_content: '思考', content: '<mm:think>思考</mm:think>答复' })]
      : [
          chunkOf({ content: '<mm:think>思考</mm:think>' }),
          chunkOf({ reasoning_content: '思考', content: '答复' }),
        ];
    const chunks = [...translateChunks(raws, { inlineReasoning: true })];
    expect(channel(chunks, 'reasoning_delta')).toBe('思考');
    expect(channel(chunks, 'text_delta')).toBe('答复');
  }
  const distinct = [
    ...translateChunks(
      [chunkOf({ reasoning_content: '原生', content: '<mm:think>内联</mm:think>答复' })],
      { inlineReasoning: true },
    ),
  ];
  expect(channel(distinct, 'reasoning_delta')).toBe('原生\n内联');
});

it('前导空白上限在整片、任意两片及逐字符输入中保持一致', () => {
  for (const count of [63, 64, 65]) {
    const raw = `${' '.repeat(count)}<mm:think>thought</mm:think>answer`;
    const expected = count <= 64 ? 'answer' : raw;
    const variants = Array.from({ length: raw.length + 1 }, (_, cut) => [
      raw.slice(0, cut),
      raw.slice(cut),
    ]);
    variants.push([...raw]);
    for (const parts of variants) {
      const chunks = [
        ...translateChunks(
          parts.map((content) => chunkOf({ content })),
          { inlineReasoning: true },
        ),
      ];
      expect(channel(chunks, 'text_delta')).toBe(expected);
    }
  }
});

it('副思考来源的重复流在收尾之前中止', () => {
  for (const nativeFirst of [true, false]) {
    let consumed = 0;
    const rawStream = function* () {
      yield chunkOf(nativeFirst ? { reasoning_content: 'seed' } : { content: '<mm:think>seed' });
      for (let i = 0; i < 100; i += 1) {
        consumed += 1;
        yield chunkOf(
          nativeFirst
            ? { content: (i === 0 ? '<mm:think>' : '') + 'loop'.repeat(32) }
            : { reasoning_content: 'loop'.repeat(32) },
        );
      }
    };
    expect(() => [...translateChunks(rawStream(), { inlineReasoning: true })]).toThrow(
      expect.objectContaining({ code: 'MODEL_DEGENERATE_OUTPUT' }),
    );
    expect(consumed).toBeLessThan(100);
  }
});

it('工具轮次中的独立闭标签在所有切点均不进入正文', () => {
  for (const suffix of ['', '最终答复']) {
    const raw = `</mm:think>${suffix}`;
    const variants = Array.from({ length: raw.length + 1 }, (_, cut) => [
      raw.slice(0, cut),
      raw.slice(cut),
    ]);
    variants.push([...raw]);
    for (const parts of variants) {
      const chunks = translated(parts);
      expect(channel(chunks, 'text_delta')).toBe(suffix);
      expect(channel(chunks, 'reasoning_delta')).toBe('');
    }
  }
  for (const raw of ['示例：</mm:think>', '```xml\n</mm:think>\n```', '</mm:thi']) {
    expect(channel(translated([...raw]), 'text_delta')).toBe(raw);
  }
});

it('独立闭标签的流式和非流式响应保留原生思考、工具调用与用量', async () => {
  const tool = { id: 'call-1', type: 'function', function: { name: 'inspect', arguments: '{}' } };
  const fetch = fakeFetch([
    {
      chunks: [
        chunkOf({ reasoning_content: '原生思考' }),
        chunkOf({ content: '</mm:' }),
        chunkOf(
          { content: 'think>', tool_calls: [{ index: 0, ...tool }] },
          { finishReason: 'tool_calls' },
        ),
        { choices: [], usage: wireUsage() },
      ],
    },
    {
      json: {
        choices: [
          {
            message: { content: '</mm:think>', reasoning_content: '原生思考', tool_calls: [tool] },
            finish_reason: 'tool_calls',
          },
        ],
        usage: wireUsage(),
      },
    },
  ]);
  const transport = createOpenAITransport({
    baseUrl: 'http://127.0.0.1:1/v1',
    apiKey: '',
    fetch: fetch as unknown as typeof globalThis.fetch,
  });
  const streamed = await readModelStream(
    transport.stream!({ model: 'MiniMax-M3', messages: [], stream: true }, { attempt: 1 }),
  );
  const completed = await transport.complete!(
    { model: 'MiniMax-M3', messages: [], stream: false },
    { attempt: 1 },
  );
  for (const result of [streamed, completed]) {
    expect(result.text).toBe('');
    expect(result.reasoning).toBe('原生思考');
    expect(result.toolCalls).toHaveLength(1);
    expect(result.stopReason).toBe('tool_use');
    expect(result.usage).toMatchObject({ outputTokens: 20 });
  }
});
