import { describe, expect, it } from 'vitest';

import { resolveThinking, validateThinking, thinkingParameters } from '@/model/thinking';
import { buildChatRequest } from '@/model/openai/request';
import { deriveMessages } from '@/session/derive';
import type { SessionEvent } from '@/session/types';

const levels = {
  kind: 'levels' as const,
  mapping: 'reasoning_effort' as const,
  defaultValue: 'ultra',
  options: [
    { value: 'ultra', enabled: true },
    { value: 'none', enabled: true, off: true },
    { value: 'low', enabled: false },
  ],
};

describe('模型思考配置', () => {
  it('只有思考内容的中断回复也能在开启模式续用，关闭模式省略它', () => {
    const messages = deriveMessages('s1', [
      { seq: 1, value: { type: 'user.message' as const, text: '分析' } },
      {
        seq: 2,
        value: { type: 'assistant.message' as const, reasoning: '未完成的分析', toolCalls: [] },
      },
      { seq: 3, value: { type: 'user.message' as const, text: '继续' } },
    ]).messages;
    const request = { model: 'model-a', messages, stream: true };
    const body = buildChatRequest({
      ...request,
      thinking: { toggle: { parameter: 'thinking.type', enabled: true } },
    });
    expect(body.messages).toEqual([
      { role: 'user', content: '分析' },
      { role: 'assistant', content: '', reasoning_content: '未完成的分析' },
      { role: 'user', content: '继续' },
    ]);
    expect(buildChatRequest(request).messages).toHaveLength(2);
  });

  it('思考历史从持久事件重建，仅在 thinking.type 开启时回传', () => {
    const events: SessionEvent[] = [
      { type: 'user.message', text: '读取文件' },
      {
        type: 'assistant.message',
        reasoning: '需要先读取文件。',
        toolCalls: [{ callId: 'c1', name: 'Read', input: { path: 'notes.md' } }],
      },
      { type: 'tool.result', callId: 'c1', name: 'Read', output: '内容' },
    ];
    const messages = deriveMessages(
      's1',
      events.map((value, index) => ({ seq: index + 1, value })),
    ).messages;
    const thinking = resolveThinking({
      kind: 'toggle',
      mapping: 'thinking.type',
      defaultValue: 'enabled',
    })!;
    const body = buildChatRequest({ model: 'model-a', messages, stream: true, thinking });
    expect((body.messages as Record<string, unknown>[])[1]).toMatchObject({
      reasoning_content: '需要先读取文件。',
      content: '',
    });
    const ordinary = buildChatRequest({ model: 'model-b', messages, stream: true });
    expect((ordinary.messages as Record<string, unknown>[])[1]).not.toHaveProperty(
      'reasoning_content',
    );
  });
  it('原生自定义值不归一化，缺省选择解析为模型默认值', () => {
    expect(resolveThinking(levels)).toEqual({ effort: 'ultra' });
    expect(resolveThinking(levels, 'none')).toEqual({ effort: 'none' });
    expect(() => resolveThinking(levels, 'low')).toThrow();
    expect(() => resolveThinking(levels, 'high')).toThrow();
  });

  it('未配置与不支持调整的旧模型不追加参数，也不接受会话覆盖', () => {
    expect(resolveThinking(undefined)).toBeUndefined();
    expect(resolveThinking({ kind: 'fixed' })).toBeUndefined();
    expect(() => resolveThinking(undefined, 'low')).toThrow();
    expect(() => resolveThinking({ kind: 'fixed' }, 'enabled')).toThrow();
  });

  it('拒绝空默认值、已取消的默认值、重复参数值和语义不明的 none', () => {
    for (const invalid of [
      { ...levels, defaultValue: '' },
      { ...levels, defaultValue: 'low' },
      { ...levels, options: [...levels.options, { value: 'ultra', enabled: true }] },
      { ...levels, options: [{ value: 'none', enabled: true }], defaultValue: 'none' },
      { kind: 'toggle', mapping: 'reasoning_effort', defaultValue: 'enabled' },
      { kind: 'toggle', mapping: 'enable_thinking', defaultValue: '' },
    ]) {
      expect(() => validateThinking(invalid)).toThrow();
    }
  });

  it('明确标注的自定义 none 不被当成关闭', () => {
    const config = {
      ...levels,
      options: [{ value: 'none', label: '标准', enabled: true }],
      defaultValue: 'none',
    };
    expect(resolveThinking(config)).toEqual({ effort: 'none' });
  });

  it.each(['enable_thinking', 'thinking.type'] as const)(
    '开关映射 %s 保留显式 false',
    (mapping) => {
      const request = resolveThinking({ kind: 'toggle', mapping, defaultValue: 'disabled' });
      expect(thinkingParameters(request)).toEqual(
        mapping === 'enable_thinking'
          ? { enable_thinking: false }
          : { thinking: { type: 'disabled' } },
      );
      expect(
        resolveThinking({ kind: 'toggle', mapping, defaultValue: 'disabled' }, 'enabled'),
      ).toEqual({ toggle: { parameter: mapping, enabled: true } });
    },
  );

  it('联合映射关闭时移除深度参数，开启时发送原生值', () => {
    const config = { ...levels, mapping: 'enable_thinking+reasoning_effort' as const };
    expect(thinkingParameters(resolveThinking(config, 'none'))).toEqual({ enable_thinking: false });
    expect(thinkingParameters(resolveThinking(config))).toEqual({
      enable_thinking: true,
      reasoning_effort: 'ultra',
    });
  });

  it('思考配置接入真实请求装配入口', () => {
    const body = buildChatRequest({
      model: 'model-a',
      messages: [],
      stream: true,
      thinking: resolveThinking(levels)!,
    });
    expect(body.reasoning_effort).toBe('ultra');
    expect(buildChatRequest({ model: 'model-b', messages: [], stream: false })).not.toHaveProperty(
      'reasoning_effort',
    );
  });
});

it('开启思考后，旧的正文和工具调用消息不附加空思考字段', () => {
  const body = buildChatRequest({
    model: 'model-a',
    stream: true,
    thinking: { toggle: { parameter: 'thinking.type', enabled: true } },
    messages: deriveMessages('s1', [
      { seq: 1, value: { type: 'assistant.message', text: '旧回复', toolCalls: [] } },
      {
        seq: 2,
        value: {
          type: 'assistant.message',
          toolCalls: [{ callId: 'c1', name: 'Read', input: {} }],
        },
      },
      {
        seq: 3,
        value: { type: 'assistant.message', text: '无思考内容', reasoning: '', toolCalls: [] },
      },
      { seq: 4, value: { type: 'assistant.message', reasoning: '分析', toolCalls: [] } },
    ]).messages,
  });
  expect(body.messages).toEqual([
    { role: 'assistant', content: '旧回复' },
    {
      role: 'assistant',
      tool_calls: [{ id: 'c1', type: 'function', function: { name: 'Read', arguments: '{}' } }],
    },
    { role: 'assistant', content: '无思考内容' },
    { role: 'assistant', content: '', reasoning_content: '分析' },
  ]);
});
