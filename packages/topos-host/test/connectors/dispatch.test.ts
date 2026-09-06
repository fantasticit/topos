import { expect, it } from 'vitest';
import { inputResult } from '@/connectors/dispatch.js';

it('只返回对应输入之后且成功结束的最终文本', () => {
  expect(
    inputResult(
      [
        { type: 'assistant.message', text: '旧结果' },
        { type: 'user.message', inputId: 'i1' },
        { type: 'assistant.message', text: '新结果' },
        { type: 'run.settled', status: 'ok' },
      ],
      'i1',
    ),
  ).toEqual({ seen: true, settled: true, text: '新结果', attachments: [] });
  expect(inputResult([{ type: 'user.message', inputId: 'i1' }], 'i1')).toEqual({
    seen: true,
    settled: false,
    text: '',
    attachments: [],
  });
});

it('收集对应运行产生的附件并按定位符去重', () => {
  expect(
    inputResult(
      [
        { type: 'user.message', inputId: 'i1' },
        {
          type: 'tool.result',
          attachments: [{ locator: 'blob:1', mediaType: 'image/png', bytes: 7, name: '图.png' }],
        },
        {
          type: 'tool.result',
          attachments: [{ locator: 'blob:1', mediaType: 'image/png', bytes: 7, name: '图.png' }],
        },
        { type: 'assistant.message', text: '已生成' },
        { type: 'run.settled', status: 'ok' },
      ],
      'i1',
    ),
  ).toEqual({
    seen: true,
    settled: true,
    text: '已生成',
    attachments: [{ locator: 'blob:1', mediaType: 'image/png', bytes: 7, name: '图.png' }],
  });
});
