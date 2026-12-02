import { expect, it } from 'vitest';
import { emptyLive, reduceLive } from '@/app/composition/live-state.js';

it('恢复只清除同一错误来源，保留较新的表单错误', () => {
  const recovery = { type: 'error', message: '', clearCode: 'WINDOW_LIFECYCLE' } as const;
  const interrupted = reduceLive(emptyLive(), {
    type: 'error',
    message: '同步中断',
    code: 'WINDOW_LIFECYCLE',
    source: 'connection',
  });
  expect(reduceLive(interrupted, recovery).lastError).toBe('');
  const formFailure = reduceLive(interrupted, {
    type: 'error',
    message: '写入被拒绝',
    code: 'WRITE_FAILED',
  });
  expect(reduceLive(formFailure, recovery)).toBe(formFailure);
});
