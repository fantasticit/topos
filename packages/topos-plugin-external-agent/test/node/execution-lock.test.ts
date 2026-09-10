import { expect, it, vi } from 'vitest';
import { executionExclusive } from '@/node/execution-lock.js';
import { digest } from '@/node/git.js';
import { managerFixture } from '@test/manager-fixture.js';

it('另一个任务长期占用目录时，取消排队立即退出且不执行', async () => {
  const fixture = managerFixture();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered = false;
  const first = executionExclusive(
    fixture.docs,
    'directory',
    new AbortController().signal,
    async () => {
      entered = true;
      await held;
    },
  );
  await expect.poll(() => entered).toBe(true);
  const abort = new AbortController();
  let ran = false;
  const second = executionExclusive(fixture.docs, 'directory', abort.signal, async () => {
    ran = true;
  });
  abort.abort();
  await expect(second).rejects.toThrow();
  expect(ran).toBe(false);
  release();
  await first;
  await executionExclusive(fixture.docs, 'directory', new AbortController().signal, async () => {
    ran = true;
  });
  expect(ran).toBe(true);
});

it('活pid占用的锁超过等待预算会退出，不运行也不删除他人的锁', async () => {
  const fixture = managerFixture();
  const key = `topos.external-agent/execution-locks/${digest('held')}.json`;
  await fixture.docs.write(key, JSON.stringify({ pid: process.pid, holder: 'other' }));
  const now = vi
    .spyOn(Date, 'now')
    .mockReturnValueOnce(0)
    .mockReturnValueOnce(0)
    .mockReturnValue(100);
  const run = vi.fn();
  try {
    await expect(
      executionExclusive(fixture.docs, 'held', new AbortController().signal, run, 50),
    ).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
    expect(JSON.parse((await fixture.docs.read(key))!).holder).toBe('other');
  } finally {
    now.mockRestore();
  }
});
