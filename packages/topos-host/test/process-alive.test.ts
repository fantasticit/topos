/**
 * **「这个 pid 还活着吗」在本包里只许有一份实现。**
 *
 * 它此前有三份（`session-lock.ts` / `parent-watchdog.ts` / `health/probe.ts`），逐字相同、
 * 前两处还都没转出去。三份同样的十行是**典型的会漂**：其中最容易漂掉的正是 `EPERM`
 * 那一支——把它当成"不在"，一把归别的用户所有的活锁就会被判成死锁并被静默接管，
 * 而那正是这把锁存在的全部理由（两个活着的写者同时写一份只追加日志）。
 *
 * 于是本用例守两件事：判据本身，以及**会话锁那一侧用的就是这一份**。
 */
import { spawnSync } from 'node:child_process';

import { describe, expect, it } from 'vitest';

import { isProcessAlive } from '@/process-alive.js';
import { isHolderAlive } from '@/session-lock.js';

/**
 * 一个**确定已经死了**的 pid：起一个立刻退出的子进程，拿它的号。
 *
 * 不用猜的号——那可能正好属于某个活着的进程，用例会在别人的机器上莫名变色。
 */
export function deadPid(): number {
  const done = spawnSync(process.execPath, ['-e', '']);
  if (done.pid === undefined) {
    throw new Error('起不出子进程，拿不到一个确定已死的 pid');
  }
  return done.pid;
}

describe('pid 存活探测', () => {
  it('本进程算活着', () => {
    expect(isProcessAlive(process.pid)).toBe(true);
  });

  it('已经退出的进程算死了', () => {
    expect(isProcessAlive(deadPid())).toBe(false);
  });

  it('非正数一律当死的——POSIX 里它们打的是进程组或一切', () => {
    expect(isProcessAlive(0)).toBe(false);
    expect(isProcessAlive(-1)).toBe(false);
    expect(isProcessAlive(1.5)).toBe(false);
    expect(isProcessAlive(Number.NaN)).toBe(false);
  });

  it('`EPERM` 算活着——有这个进程，只是不归本用户管', () => {
    /*
     * 造不出一个真的属于别的用户的 pid（用例不该要 root），所以直接把内核那一问
     * 换掉：这条分支的全部内容就是"抛出来的是 EPERM 时答什么"。
     */
    const perm = Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
    expect(
      isProcessAlive(process.pid, () => {
        throw perm;
      }),
    ).toBe(true);
  });

  it('别的错误一律当死的', () => {
    const gone = Object.assign(new Error('no such process'), { code: 'ESRCH' });
    expect(
      isProcessAlive(process.pid, () => {
        throw gone;
      }),
    ).toBe(false);
  });
});

describe('收编：会话锁用的就是这一份', () => {
  it('`isHolderAlive` 与 `isProcessAlive` 是同一个函数', () => {
    // 断言的是**同一性**而不是"两个都答 true"：后者在两份实现漂开之后仍然绿。
    expect(isHolderAlive).toBe(isProcessAlive);
  });
});
