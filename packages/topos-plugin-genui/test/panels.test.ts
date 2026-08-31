import { expect, it } from 'vitest';
import { panelsOf, pendingGenUiCallsOf } from '@/panels.js';

it('只从成功工具的真实持久输入恢复侧栏，溢出不丢失文档', () => {
  const document = { items: [{ type: 'text', content: '说明' }] };
  const records = [
    {
      seq: 1,
      value: {
        type: 'assistant.message',
        toolCalls: [{ callId: 'c1', name: 'genui_render', input: { document } }],
      },
    },
    {
      seq: 2,
      value: { type: 'tool.result', name: 'genui_render', callId: 'c1', output: '完整内容已溢出' },
    },
    {
      seq: 3,
      value: {
        type: 'tool.result',
        name: 'genui_render',
        callId: 'c2',
        isError: true,
        output: JSON.stringify(document),
      },
    },
  ];
  expect(panelsOf(records)).toEqual([{ id: 'c1', document }]);
});

it('未落定的界面调用仍需等待，成功或失败落盘后均停止等待', () => {
  const records = [
    {
      value: {
        type: 'assistant.message',
        toolCalls: [
          { name: 'genui_render', callId: 'pending' },
          { name: 'genui_render', callId: 'failed' },
          { name: 'other', callId: 'other' },
        ],
      },
    },
    { value: { type: 'tool.result', callId: 'failed', isError: true } },
  ];
  expect(pendingGenUiCallsOf(records)).toEqual(['pending']);
  expect(
    pendingGenUiCallsOf([...records, { value: { type: 'tool.result', callId: 'pending' } }]),
  ).toEqual([]);
});
