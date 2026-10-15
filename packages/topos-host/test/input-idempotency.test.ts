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

/**
 * **同进程合并表必须有上限。**
 *
 * 成功的条目一度只增不删（`entries.delete` 只写在 catch 分支里），而这张表以宿主为键
 * 常驻：长活的 daemon 每收一条外部消息、每跑一次后台作业就多一条，没有任何淘汰路径。
 *
 * 直接删掉成功条目是不对的——排队那条路在 `submitOnce` 返回时**还没有**任何持久记录
 * （`user.message` 要等队列放行、运行真的开跑才落盘），删了就会重复执行。所以这里
 * 取的是上限淘汰：近处仍然合并，远处回落到持久判据。
 */
it('同进程合并表有上限，最早的条目会被淘汰', async () => {
  const owner = {};
  const read = async (): Promise<{ value: { type: string; inputId?: string } }[]> => [];
  const run = vi.fn(async () => 'session');
  await submitOnce(owner, 's1', 'first', read, run, () => 'existing');
  for (let index = 0; index < 1000; index += 1) {
    await submitOnce(owner, 's1', `filler-${String(index)}`, read, run, () => 'existing');
  }

  await submitOnce(owner, 's1', 'first', read, run, () => 'existing');

  expect(run).toHaveBeenCalledTimes(1002);
});

it('上限之内的重复提交仍然合并到同一次执行', async () => {
  const owner = {};
  const read = async (): Promise<{ value: { type: string; inputId?: string } }[]> => [];
  const run = vi.fn(async () => 'session');
  await submitOnce(owner, 's2', 'same', read, run, () => 'existing');

  await submitOnce(owner, 's2', 'same', read, run, () => 'existing');

  expect(run).toHaveBeenCalledTimes(1);
});
