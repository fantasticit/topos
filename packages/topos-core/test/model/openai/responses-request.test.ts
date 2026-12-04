/**
 * Responses 请求装配：本包历史投影 → `/v1/responses` 请求体。
 *
 * 每一条断言对应一种「端点整体拒绝」或「悄悄少了点东西」的失效模式：function_call 带上
 * `fc_…` 形式的 id 会被要求同时给出前面的 reasoning 项；非推理模型收到 `reasoning`
 * 会 400；工具结果合并成一条会让第二个结果失去它的 `call_id`。
 */
import { describe, expect, it } from 'vitest';

import { ERROR_PREFIX, buildChatRequest } from '@/model/openai/request';
import { buildResponsesRequest } from '@/model/openai/responses-request';
import type { TransportRequest } from '@/model/types';
import type { SessionEvent } from '@/session/types';

import { messagesOf } from '../support';

type Item = Record<string, unknown>;

const PNG_B64 = 'iVBORw0KGgo=';

function requestOf(
  events: readonly SessionEvent[],
  extra: Partial<TransportRequest> = {},
): TransportRequest {
  return { model: 'm-1', messages: messagesOf(events), stream: true, ...extra };
}

function inputOf(body: Record<string, unknown>): readonly Item[] {
  return body.input as readonly Item[];
}

describe('Responses 请求装配：历史', () => {
  it('开头的系统提示词并入 instructions，中途的系统消息留在原位写成 developer', () => {
    // 中途的系统消息来自扩展投影（role 为 system 的 message），这里按段投影后拼接。
    const one = (event: SessionEvent) => messagesOf([event]);
    const body = buildResponsesRequest({
      model: 'm-1',
      stream: true,
      messages: [
        ...one({ type: 'system.prompt', text: '你是助手' }),
        ...one({ type: 'user.message', text: '你好' }),
        ...one({ type: 'system.prompt', text: '请用中文回答' }),
        ...one({ type: 'user.message', text: '再说一遍' }),
      ],
    });

    expect(body.instructions).toBe('你是助手');
    expect(inputOf(body)).toEqual([
      { type: 'message', role: 'user', content: '你好' },
      { type: 'message', role: 'developer', content: '请用中文回答' },
      { type: 'message', role: 'user', content: '再说一遍' },
    ]);
  });

  it('用户消息的图片写成 input_image 的 data 地址，取不到字节的丢弃', () => {
    const body = buildResponsesRequest(
      requestOf(
        [
          {
            type: 'user.message',
            text: '看图',
            attachments: [
              { locator: 'b-1', mediaType: 'image/png' },
              { locator: 'missing', mediaType: 'image/png' },
            ],
          },
        ],
        { inlineMedia: { 'b-1': { mediaType: 'image/png', base64: PNG_B64 } } },
      ),
    );

    expect(inputOf(body)).toEqual([
      {
        type: 'message',
        role: 'user',
        content: [
          { type: 'input_text', text: '看图' },
          { type: 'input_image', image_url: `data:image/png;base64,${PNG_B64}`, detail: 'auto' },
        ],
      },
    ]);
  });

  it('工具调用写成不带 id 的 function_call；同一批结果各成一条 function_call_output，失败有前缀', () => {
    const body = buildResponsesRequest(
      requestOf([
        { type: 'user.message', text: '读两个' },
        {
          type: 'assistant.message',
          text: '我先读一下',
          toolCalls: [
            { callId: 'call_a', name: 'Read', input: { path: 'a.md' } },
            { callId: 'call_b', name: 'Read', input: { path: 'b.md' } },
          ],
        },
        { type: 'tool.result', callId: 'call_a', name: 'Read', output: 'A 的内容' },
        { type: 'tool.result', callId: 'call_b', name: 'Read', output: '找不到', isError: true },
      ]),
    );
    const items = inputOf(body);

    expect(items.slice(1, 4)).toEqual([
      { type: 'message', role: 'assistant', content: '我先读一下' },
      { type: 'function_call', call_id: 'call_a', name: 'Read', arguments: '{"path":"a.md"}' },
      { type: 'function_call', call_id: 'call_b', name: 'Read', arguments: '{"path":"b.md"}' },
    ]);
    expect(
      items.filter((item) => item.type === 'function_call').every((item) => !('id' in item)),
    ).toBe(true);
    expect(items.slice(4)).toEqual([
      { type: 'function_call_output', call_id: 'call_a', output: 'A 的内容' },
      { type: 'function_call_output', call_id: 'call_b', output: `${ERROR_PREFIX}找不到` },
    ]);
  });

  it('工具结果带的图在这一批 output 排完之后补一条只有 input_image 的 user 消息', () => {
    const body = buildResponsesRequest(
      requestOf(
        [
          { type: 'user.message', text: '看两张' },
          {
            type: 'assistant.message',
            toolCalls: [
              { callId: 'c1', name: 'Read' },
              { callId: 'c2', name: 'Read' },
            ],
          },
          {
            type: 'tool.result',
            callId: 'c1',
            name: 'Read',
            output: '一',
            attachments: [{ locator: 'i1', mediaType: 'image/png', modelVisible: true }],
          },
          { type: 'tool.result', callId: 'c2', name: 'Read', output: '二' },
        ],
        { inlineMedia: { i1: { mediaType: 'image/png', base64: PNG_B64 } } },
      ),
    );

    expect(inputOf(body).map((item) => item.type ?? item.role)).toEqual([
      'message',
      'function_call',
      'function_call',
      'function_call_output',
      'function_call_output',
      'message',
    ]);
    expect(inputOf(body).at(-1)).toEqual({
      type: 'message',
      role: 'user',
      content: [
        { type: 'input_image', image_url: `data:image/png;base64,${PNG_B64}`, detail: 'auto' },
      ],
    });
  });
});

describe('Responses 请求装配：参数', () => {
  const events: SessionEvent[] = [{ type: 'user.message', text: '你好' }];

  it('工具是扁平形状且 strict 为 false', () => {
    const body = buildResponsesRequest(
      requestOf(events, {
        tools: [{ name: 'Read', description: '读文件', schema: { type: 'object' } }],
      }),
    );

    expect(body.tools).toEqual([
      {
        type: 'function',
        name: 'Read',
        description: '读文件',
        parameters: { type: 'object' },
        strict: false,
      },
    ]);
  });

  it('推理强度有值时才带 reasoning 与加密推理 include；没有时两者都不带', () => {
    const withEffort = buildResponsesRequest(requestOf(events, { thinking: { effort: 'high' } }));
    const without = buildResponsesRequest(requestOf(events));

    expect(withEffort.reasoning).toEqual({ effort: 'high' });
    expect(withEffort.include).toEqual(['reasoning.encrypted_content']);
    expect('reasoning' in without).toBe(false);
    expect('include' in without).toBe(false);
  });

  it('固定 store:false，输出上限写成 max_output_tokens，温度只在给出时透传', () => {
    const body = buildResponsesRequest(
      requestOf(events, { maxOutputTokens: 512, temperature: 0.3, stream: false }),
    );

    expect(body).toMatchObject({
      model: 'm-1',
      store: false,
      stream: false,
      max_output_tokens: 512,
      temperature: 0.3,
    });
    expect('max_tokens' in body).toBe(false);
    expect('top_p' in body).toBe(false);
    expect('previous_response_id' in body).toBe(false);
  });
});

describe('Responses 请求装配：加密推理续传', () => {
  const REASONING = {
    type: 'reasoning',
    id: 'rs_1',
    encrypted_content: 'enc-1',
    summary: [],
  };

  function historyWith(replay?: { wire: string; model: string }): SessionEvent[] {
    return [
      { type: 'user.message', text: '读一下' },
      {
        type: 'assistant.message',
        text: '我先读一下',
        toolCalls: [{ callId: 'call_a', name: 'Read', input: { path: 'a.md' } }],
        ...(replay === undefined
          ? {}
          : {
              reasoningReplay: {
                ...replay,
                items: [REASONING, { type: 'message', phase: 'commentary' }],
              },
            }),
      },
      { type: 'tool.result', callId: 'call_a', name: 'Read', output: 'A' },
    ];
  }

  it('模型与线上形状一致：reasoning 项排在这一步的消息与调用之前，phase 原样回填', () => {
    const body = buildResponsesRequest(
      requestOf(historyWith({ wire: 'openai-responses', model: 'm-1' })),
    );

    expect(inputOf(body).slice(1, 4)).toEqual([
      REASONING,
      { type: 'message', role: 'assistant', content: '我先读一下', phase: 'commentary' },
      { type: 'function_call', call_id: 'call_a', name: 'Read', arguments: '{"path":"a.md"}' },
    ]);
  });

  it('换了模型不回放', () => {
    const body = buildResponsesRequest(
      requestOf(historyWith({ wire: 'openai-responses', model: 'm-0' })),
    );

    expect(inputOf(body).some((item) => item.type === 'reasoning')).toBe(false);
    expect(inputOf(body).some((item) => 'phase' in item)).toBe(false);
  });

  it('线上形状不同不回放', () => {
    const body = buildResponsesRequest(
      requestOf(historyWith({ wire: 'other-wire', model: 'm-1' })),
    );

    expect(inputOf(body).some((item) => item.type === 'reasoning')).toBe(false);
  });

  it('chat completions 的请求体不受续传数据影响，与不带时逐字节相同', () => {
    const plain = historyWith();
    const thinking = { toggle: { parameter: 'thinking.type' as const, enabled: true } };
    const withReplay = requestOf(historyWith({ wire: 'openai-responses', model: 'm-1' }), {
      thinking,
    });

    expect(JSON.stringify(buildChatRequest(withReplay))).toBe(
      JSON.stringify(buildChatRequest(requestOf(plain, { thinking }))),
    );
  });
});
