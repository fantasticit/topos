import { expect, it } from 'vitest';
import { serializeSessionOperation } from '@/session-operation-gate.js';
import type { ToposHost } from '@/host.js';
it('同任务输入准备与历史操作串行，失败释放后继，不同任务不互相阻塞', async () => {
  const host = {} as ToposHost;
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const seen: string[] = [];
  const first = serializeSessionOperation(host, 'a', async () => {
    seen.push('a-start');
    await barrier;
    seen.push('a-end');
  });
  const second = serializeSessionOperation(host, 'a', async () => {
    seen.push('a-second');
  });
  await serializeSessionOperation(host, 'b', async () => {
    seen.push('b');
  });
  expect(seen).toEqual(['a-start', 'b']);
  release();
  await Promise.all([first, second]);
  expect(seen).toEqual(['a-start', 'b', 'a-end', 'a-second']);
  await expect(
    serializeSessionOperation(host, 'a', async () => {
      throw new Error('失败');
    }),
  ).rejects.toThrow();
  expect(await serializeSessionOperation(host, 'a', async () => 42)).toBe(42);
});
