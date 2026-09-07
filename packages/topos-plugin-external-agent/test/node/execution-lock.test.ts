import { expect, it } from 'vitest';
import { executionExclusive } from '@/node/execution-lock.js';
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
