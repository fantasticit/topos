import { expect, it, vi } from 'vitest';
import { describeTaskFailure } from '@/features/conversation/model/task-error.js';
it('仅发送稳定代码以读取本地化安全说明，不回显系统错误与私有路径', async () => {
  const call = vi.fn(async () => ({ title: '已核对', reason: '需要刷新', nextAction: '重新确认' }));
  const raw = { message: '/private/local-user/secret', data: { code: 'HISTORY_CONFLICT' } };
  const result = await describeTaskFailure(call, raw);
  expect(call).toHaveBeenCalledWith('locale.error.describe', { code: 'HISTORY_CONFLICT' });
  expect(result).not.toContain(raw.message);
  const offline = await describeTaskFailure(
    vi.fn(async () => {
      throw new Error('未连接');
    }),
    raw,
  );
  expect(offline).not.toContain(raw.message);
});
