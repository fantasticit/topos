import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import { isExternalProcessAlive } from '@/node/process-alive.js';

/**
 * 这个判断决定「能不能接管另一个宿主留下的任务目录」。判活为死，两个进程会同时在
 * 同一棵工作树里写；判死为活，那条任务永远接管不了。
 */
describe('外部进程存活判定', () => {
  it('当前进程算活着', () => {
    expect(isExternalProcessAlive(process.pid)).toBe(true);
  });

  it('已经退出的进程算死了，它的目录可以被接管', async () => {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => undefined, 60_000)'], {
      stdio: 'ignore',
    });
    await once(child, 'spawn');
    const pid = child.pid!;
    expect(isExternalProcessAlive(pid)).toBe(true);

    child.kill('SIGKILL');
    await once(child, 'exit');

    expect(isExternalProcessAlive(pid)).toBe(false);
  });

  it('不是正整数的进程号一律当死处理，不去问内核', () => {
    expect(
      [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2].map(isExternalProcessAlive),
    ).toEqual([false, false, false, false, false]);
  });

  it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)(
    '无权查询的进程仍算活着，不能因为看不见就去抢它的目录',
    () => {
      // 1 号进程存在但普通用户无权发信号，内核回的是 EPERM 而不是 ESRCH。
      expect(isExternalProcessAlive(1)).toBe(true);
    },
  );
});
