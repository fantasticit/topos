import { describe, expect, it } from 'vitest';

import { buildChatRequest } from '@/model/openai/request';
import { createCacheAssembler } from '@/model/cache';
import type { TransportRequest } from '@/model/types';
import type { SessionEvent } from '@/session/types';

import { messagesOf } from '../support';

/**
 * 请求装配：本包的历史投影 → OpenAI 形状的请求体。
 *
 * 断言集中在两件事上：**成对的工具调用与结果不能拆散**（拆散了端点会整体拒绝请求），
 * 以及**请求体里不许出现任何显式缓存字段**（design D4：那样的字段不存在了）。
 */
function requestOf(
  events: readonly SessionEvent[],
  extra: Partial<TransportRequest> = {},
): TransportRequest {
  return { model: 'topos-test-model', messages: messagesOf(events), stream: true, ...extra };
}

type WireMessage = { role: string; content?: unknown; tool_calls?: unknown; tool_call_id?: string };

function messagesIn(body: Record<string, unknown>): readonly WireMessage[] {
  return body.messages as readonly WireMessage[];
}

describe('请求装配：角色与内容块', () => {
  it('系统提示词是一条 system 消息，不是顶层字段', () => {
    const body = buildChatRequest(
      requestOf([
        { type: 'system.prompt', text: '你是 Topos。' },
        { type: 'user.message', text: '干活' },
      ]),
    );

    expect(messagesIn(body)).toEqual([
      { role: 'system', content: '你是 Topos。' },
      { role: 'user', content: '干活' },
    ]);
  });

  it('助手的工具调用挂在 tool_calls 数组上，入参序列化成字符串', () => {
    const body = buildChatRequest(
      requestOf([
        { type: 'user.message', text: '读一下' },
        {
          type: 'assistant.message',
          text: '这就读',
          toolCalls: [{ callId: 'call_1', name: 'Read', input: { path: 'notes.md' } }],
        },
      ]),
    );

    expect(messagesIn(body)[1]).toEqual({
      role: 'assistant',
      content: '这就读',
      tool_calls: [
        {
          id: 'call_1',
          type: 'function',
          function: { name: 'Read', arguments: '{"path":"notes.md"}' },
        },
      ],
    });
  });

  it('没有入参的调用发空对象——端点不接受缺 arguments 的函数调用', () => {
    const body = buildChatRequest(
      requestOf([
        { type: 'user.message', text: '探一下' },
        { type: 'assistant.message', toolCalls: [{ callId: 'call_1', name: 'Probe' }] },
      ]),
    );
    const assistant = messagesIn(body)[1] as { tool_calls: { function: { arguments: string } }[] };

    expect(assistant.tool_calls[0]?.function.arguments).toBe('{}');
    // 只调工具不说话是常态：不该硬塞一个空正文进去。
    expect('content' in (messagesIn(body)[1] as object)).toBe(false);
  });

  it('工具结果是独立的 tool 消息，靠 tool_call_id 与调用配对', () => {
    const body = buildChatRequest(
      requestOf([
        { type: 'user.message', text: '读一下' },
        { type: 'assistant.message', toolCalls: [{ callId: 'call_1', name: 'Read' }] },
        { type: 'tool.result', callId: 'call_1', name: 'Read', output: '文件内容' },
      ]),
    );

    expect(messagesIn(body)[2]).toEqual({
      role: 'tool',
      tool_call_id: 'call_1',
      content: '文件内容',
    });
  });

  it('失败的工具结果照样回传，且带得出「这是一次失败」', () => {
    const body = buildChatRequest(
      requestOf([
        { type: 'assistant.message', toolCalls: [{ callId: 'call_1', name: 'Read' }] },
        {
          type: 'tool.result',
          callId: 'call_1',
          name: 'Read',
          output: '没有这个文件',
          isError: true,
        },
      ]),
    );
    const result = messagesIn(body)[1] as { content: string };

    // 内容里必须留下失败的痕迹：只回正文，模型会把一次失败当成正常结果继续往下走。
    expect(result.content).toContain('没有这个文件');
    expect(result.content).not.toBe('没有这个文件');
  });

  it('取不回内容的附件块被跳过，且不产生一条空消息', () => {
    const body = buildChatRequest(
      requestOf([
        {
          type: 'user.message',
          text: '看这个',
          attachments: [{ locator: `sha256:${'a'.repeat(64)}` }],
        },
      ]),
    );

    expect(messagesIn(body)).toEqual([{ role: 'user', content: '看这个' }]);
  });
});

describe('请求装配：参数与工具声明', () => {
  it('工具模式按 function 形状下发，描述缺省为空串而不是消失', () => {
    const body = buildChatRequest(
      requestOf([{ type: 'user.message', text: 'hi' }], {
        tools: [{ name: 'Read', schema: { type: 'object', properties: {} } }],
      }),
    );

    expect(body.tools).toEqual([
      {
        type: 'function',
        function: { name: 'Read', description: '', parameters: { type: 'object', properties: {} } },
      },
    ]);
  });

  it('流式请求显式索要用量——不要它，流式下就一项用量都拿不到', () => {
    const body = buildChatRequest(requestOf([{ type: 'user.message', text: 'hi' }]));

    expect(body.stream).toBe(true);
    expect(body.stream_options).toEqual({ include_usage: true });
  });

  it('非流式请求不带流式选项', () => {
    const body = buildChatRequest(
      requestOf([{ type: 'user.message', text: 'hi' }], { stream: false }),
    );

    expect(body.stream).toBe(false);
    expect('stream_options' in body).toBe(false);
  });

  it('输出上限的字段名可切换——推理模型只认 max_completion_tokens', () => {
    const request = requestOf([{ type: 'user.message', text: 'hi' }], { maxOutputTokens: 512 });

    expect(buildChatRequest(request).max_tokens).toBe(512);
    expect(buildChatRequest(request, { maxTokensField: 'max_completion_tokens' })).toMatchObject({
      max_completion_tokens: 512,
    });
  });

  it('没给输出上限就一个字段都不发，由端点用它自己的缺省值', () => {
    const body = buildChatRequest(requestOf([{ type: 'user.message', text: 'hi' }]));

    expect('max_tokens' in body).toBe(false);
    expect('max_completion_tokens' in body).toBe(false);
  });
});

describe('缓存：显式断点已经不存在，请求体里一个字段都不许有', () => {
  it('带着装配好的前缀发请求，请求体里仍然没有任何缓存字段', () => {
    const messages = messagesOf([
      { type: 'system.prompt', text: '你是 Topos。' },
      { type: 'user.message', text: '干活' },
    ]);
    const cache = createCacheAssembler({ tailSize: 0 }).assemble({ messages });

    const body = buildChatRequest({ model: 'm', messages, stream: true, cache });
    const serialized = JSON.stringify(body);

    // 段与稳定前缀是给守卫与遥测看的，不是给端点看的：这个接口上没有位置可以标记。
    expect(cache.segments.length).toBeGreaterThan(0);
    expect(serialized).not.toContain('cache');
    expect(serialized).not.toContain('breakpoint');
    expect(serialized).not.toContain('ephemeral');
  });
});
