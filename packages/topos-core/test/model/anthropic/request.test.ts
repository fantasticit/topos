/**
 * Anthropic Messages 请求装配：本包历史投影 → `/v1/messages` 请求体。
 *
 * 每条断言对应一种「端点整体拒绝」的失效模式：系统提示词写成消息、工具结果不在用户消息
 * 最前、相邻同角色未合并、缺 `max_tokens`、思考块丢签名或回传给了别的模型。
 */
import { describe, expect, it } from 'vitest';

import { DEFAULT_MAX_TOKENS, buildMessagesRequest } from '@/model/anthropic/request';
import type { TransportRequest } from '@/model/types';
import type { SessionEvent } from '@/session/types';

import { messagesOf } from '../support';

type Block = Record<string, unknown>;
type Wire = { role: string; content: Block[] };

const PNG_B64 = 'iVBORw0KGgo=';

function requestOf(
  events: readonly SessionEvent[],
  extra: Partial<TransportRequest> = {},
): TransportRequest {
  return { model: 'claude-x', messages: messagesOf(events), stream: true, ...extra };
}

function wireOf(body: Record<string, unknown>): readonly Wire[] {
  return body.messages as readonly Wire[];
}

describe('Anthropic Messages 请求装配：历史', () => {
  it('开头的系统提示词进顶层 system，中途的系统消息以用户文本留在原位并与相邻用户消息合并', () => {
    const one = (event: SessionEvent) => messagesOf([event]);
    const body = buildMessagesRequest({
      model: 'claude-x',
      stream: true,
      messages: [
        ...one({ type: 'system.prompt', text: '你是助手' }),
        ...one({ type: 'user.message', text: '你好' }),
        ...one({ type: 'system.prompt', text: '请用中文回答' }),
      ],
    });

    expect(body.system).toBe('你是助手');
    expect(wireOf(body)).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: '你好' },
          { type: 'text', text: '请用中文回答' },
        ],
      },
    ]);
  });

  it('工具调用写成 tool_use 块，同一批结果合进一条用户消息的最前面，失败走 is_error', () => {
    const body = buildMessagesRequest(
      requestOf([
        { type: 'user.message', text: '读两个' },
        {
          type: 'assistant.message',
          text: '我先读一下',
          toolCalls: [
            { callId: 'toolu_a', name: 'Read', input: { path: 'a.md' } },
            { callId: 'toolu_b', name: 'Read', input: { path: 'b.md' } },
          ],
        },
        { type: 'tool.result', callId: 'toolu_a', name: 'Read', output: 'A 的内容' },
        { type: 'tool.result', callId: 'toolu_b', name: 'Read', output: '找不到', isError: true },
        { type: 'user.message', text: '继续' },
      ]),
    );

    expect(wireOf(body).slice(1)).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'text', text: '我先读一下' },
          { type: 'tool_use', id: 'toolu_a', name: 'Read', input: { path: 'a.md' } },
          { type: 'tool_use', id: 'toolu_b', name: 'Read', input: { path: 'b.md' } },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_a', content: 'A 的内容' },
          { type: 'tool_result', tool_use_id: 'toolu_b', content: '找不到', is_error: true },
          { type: 'text', text: '继续' },
        ],
      },
    ]);
  });

  it('用户与工具结果带的图写成 base64 image 块，取不到字节的丢弃', () => {
    const body = buildMessagesRequest(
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

    expect(wireOf(body)[0]?.content).toEqual([
      { type: 'text', text: '看图' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_B64 } },
    ]);
  });

  it('max_tokens 必填：档案给了用档案的，没给用缺省值；工具写成 input_schema', () => {
    const tools = [{ name: 'Read', description: '读文件', schema: { type: 'object' } }];
    const given = buildMessagesRequest(
      requestOf([{ type: 'user.message', text: '你好' }], { maxOutputTokens: 1, tools }),
    );
    const fallback = buildMessagesRequest(requestOf([{ type: 'user.message', text: '你好' }]));

    expect(given.max_tokens).toBe(1);
    expect(given.tools).toEqual([
      { name: 'Read', description: '读文件', input_schema: { type: 'object' } },
    ]);
    expect(fallback.max_tokens).toBe(DEFAULT_MAX_TOKENS);
    expect(fallback).not.toHaveProperty('tools');
  });
});

describe('Anthropic Messages 请求装配：思考', () => {
  const THINKING = { type: 'thinking', thinking: '想一想', signature: 'sig-1' };

  function historyWith(replay?: { wire: string; model: string }): SessionEvent[] {
    return [
      { type: 'user.message', text: '读一下' },
      {
        type: 'assistant.message',
        text: '我先读一下',
        toolCalls: [{ callId: 'toolu_a', name: 'Read', input: { path: 'a.md' } }],
        ...(replay === undefined
          ? {}
          : {
              reasoningReplay: {
                ...replay,
                items: [THINKING, { type: 'text' }, { type: 'tool_use', id: 'toolu_a' }],
              },
            }),
      },
      { type: 'tool.result', callId: 'toolu_a', name: 'Read', output: 'A' },
    ];
  }

  it('同一线上形状、同一模型：思考块带签名原样回传，按产出时的块序排在正文与调用之前', () => {
    const body = buildMessagesRequest(
      requestOf(historyWith({ wire: 'anthropic-messages', model: 'claude-x' })),
    );

    expect(wireOf(body)[1]?.content).toEqual([
      THINKING,
      { type: 'text', text: '我先读一下' },
      { type: 'tool_use', id: 'toolu_a', name: 'Read', input: { path: 'a.md' } },
    ]);
  });

  it('别的模型或别的线上形状产出的续传状态一律不回传', () => {
    for (const replay of [
      { wire: 'anthropic-messages', model: 'claude-y' },
      { wire: 'openai-responses', model: 'claude-x' },
    ]) {
      const content = wireOf(buildMessagesRequest(requestOf(historyWith(replay))))[1]?.content;
      expect(content?.map((block) => block.type)).toEqual(['text', 'tool_use']);
    }
  });

  it('档位映射成 output_config.effort 并开自适应思考；开关映射成 thinking.type；都没有时不带', () => {
    const base = [{ type: 'user.message', text: '你好' }] as const;
    const effort = buildMessagesRequest(requestOf(base, { thinking: { effort: 'high' } }));
    const off = buildMessagesRequest(
      requestOf(base, {
        thinking: { toggle: { parameter: 'thinking.type', enabled: false } },
      }),
    );
    const none = buildMessagesRequest(requestOf(base));

    expect(effort.thinking).toEqual({ type: 'adaptive', display: 'summarized' });
    expect(effort.output_config).toEqual({ effort: 'high' });
    expect(off.thinking).toEqual({ type: 'disabled' });
    expect(off).not.toHaveProperty('output_config');
    expect(none).not.toHaveProperty('thinking');
    expect(none).not.toHaveProperty('output_config');
  });
});
