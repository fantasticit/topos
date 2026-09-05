import { expect, it, vi } from 'vitest';
import { submitOnce } from '@/input-idempotency.js';

it('重建宿主后依据持久输入来源拒绝再次提交', async () => {
  const records: { value: { type: string; inputId: string } }[] = [];
  const read = async () => records;
  const run = vi.fn(async () => {
    records.push({ value: { type: 'user.message', inputId: 'source-1' } });
    return 'session';
  });
  await submitOnce({}, 's1', 'source-1', read, run, () => 'session');
  await submitOnce({}, 's1', 'source-1', read, run, () => 'session');
  expect(run).toHaveBeenCalledTimes(1);
});
