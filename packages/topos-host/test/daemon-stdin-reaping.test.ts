/**
 * **夹具进程在任何收尾路径之后都不留孤儿。**
 *
 * 判据是 pid：回收之前先记下「命令行里带着这个数据根」的全部进程（含 tsx 之类的
 * 包装层所衍生的真身），回收之后逐个断言已死。不靠 sleep——`SIGKILL` 之后用轮询等
 * 内核回收。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { isProcessAlive } from '@/process-alive.js';

import { pidsMentioning, reapDaemonFixture, spawnDaemonFixture } from './daemon-fixture-process.js';
import { tempHome } from './support.js';

const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const one of cleanup.splice(0)) {
    one();
  }
});

async function until(label: string, ready: () => boolean): Promise<void> {
  const begun = Date.now();
  while (!ready()) {
    if (Date.now() - begun > 60_000) {
      throw new Error(`等「${label}」超时`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
  }
}

describe.skipIf(process.platform === 'win32')('夹具进程的回收', () => {
  it('stdin 无对端的夹具被回收后，它的整棵进程树一个都不剩', async () => {
    const home = await tempHome();
    const child = spawnDaemonFixture(home, 'ignore');
    cleanup.push(() => reapDaemonFixture(child, home));
    await until('夹具进程出现在进程表里', () => pidsMentioning(home).length > 0);
    const before = pidsMentioning(home);

    reapDaemonFixture(child, home);
    await until('夹具全部退出', () => before.every((pid) => !isProcessAlive(pid)));

    expect(pidsMentioning(home)).toEqual([]);
  }, 90_000);
});
