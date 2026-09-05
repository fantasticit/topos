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
  ).toEqual({ seen: true, settled: true, text: '新结果' });
  expect(inputResult([{ type: 'user.message', inputId: 'i1' }], 'i1')).toEqual({
    seen: true,
    settled: false,
    text: '',
  });
});
