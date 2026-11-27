import { expect, it } from 'vitest';
import { normalizeHistory } from '@/node/adapters.js';
it('每个来源按原生格式识别；历史工具只能成为证据，不产生待执行事件', () => {
  const value = normalizeHistory('claude', [
    { type: 'user', uuid: 'u', message: { role: 'user', content: '问题' } },
    {
      type: 'assistant',
      uuid: 'a',
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: '回答' },
          { type: 'tool_use', id: 'call', name: 'shell', input: { command: 'write' } },
        ],
      },
    },
  ]);
  expect(value.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
  expect(value.evidence).toHaveLength(1);
  expect(value).not.toHaveProperty('permissions');
  const codex = normalizeHistory('codex', [
    { type: 'session_meta', payload: { id: 'thread' } },
    {
      type: 'response_item',
      payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '提问' }] },
    },
  ]);
  expect(codex.messages).toHaveLength(1);
  expect(() => normalizeHistory('factory', [])).toThrow();
});
it('树状来源只选当前分支，拒绝不支持的版本与循环', () => {
  const records = [
    { type: 'session', version: 3, id: 's' },
    { id: 'u', parentId: null, type: 'message', message: { role: 'user', content: 'u' } },
    { id: 'old', parentId: 'u', type: 'message', message: { role: 'assistant', content: 'old' } },
    { id: 'new', parentId: 'u', type: 'message', message: { role: 'assistant', content: 'new' } },
  ];
  expect(normalizeHistory('pi', records).messages.map((m) => m.text)).toEqual(['u', 'new']);
  expect(() => normalizeHistory('pi', [{ type: 'session', version: 4 }])).toThrow();
  expect(() =>
    normalizeHistory('pi', [
      { type: 'session', version: 3 },
      { id: 'x', parentId: 'x', type: 'message', message: { role: 'user', content: 'x' } },
    ]),
  ).toThrow();
});
