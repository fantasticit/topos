/**
 * **父进程没了，sidecar 必须自己收场。**
 *
 * 壳正常退出时会 `kill_sidecar`；但壳被 `SIGKILL`、被系统杀掉、或自己崩了的时候，
 * 那条路一步都走不到——sidecar 就成了**孤儿**：没有窗口、没人管，却仍然听着端口、
 * 握着会话锁。实测（打包后的 `.app`）：`pkill` 掉壳之后 sidecar 活得好好的，
 * 下一次启动机器上就有两个 sidecar。
 *
 * 孤儿比"没启动"更难查，因为它**看起来一切正常**：
 *
 *  - 它握着的会话锁 pid 是**活的**，`isHolderAlive` 判不出来，于是新实例接不回
 *    那些会话——用户看到的是「会话 X 不存在」，而那把锁的主人是一个他早就关掉的窗口；
 *  - 每关一次窗口就多攒一个，每个都占着端口与内存。
 *
 * 所以要有一条自己的退路：**盯着父进程**，它没了就收场。
 *
 * `--parent-pid` 是**显式开关**而不是默认行为：这个二进制也可能被人从终端直接
 * 起来用（`topos-host --home ...`），那时它的父进程就是那个 shell，shell 一退
 * 它就跟着死掉，是个惊喜而不是特性。壳会传这个参数，手工起的不传。
 */
import { spawnSync } from 'node:child_process';

import { describe, expect, it } from 'vitest';

import { parentPidOf, watchParent } from '@/parent-watchdog.js';

/**
 * 一个**确定已经死了**的 pid：起一个立刻退出的子进程，拿它的号。
 *
 * 不用猜的号——那可能正好属于某个活着的进程，用例会在别人的机器上莫名变色。
 */
function deadPid(): number {
  const done = spawnSync(process.execPath, ['-e', '']);
  if (done.pid === undefined) {
    throw new Error('起不出子进程，拿不到一个确定已死的 pid');
  }
  return done.pid;
}

describe('从命令行读父进程号', () => {
  it('给了就认', () => {
    expect(parentPidOf(['--home', '/x', '--parent-pid', '4321'])).toBe(4321);
  });

  it('没给就不装看门狗——手工起的进程不该跟着 shell 一起死', () => {
    expect(parentPidOf(['--home', '/x'])).toBeUndefined();
  });

  it('给了个不像数字的东西，当没给——**不许猜**', () => {
    expect(parentPidOf(['--parent-pid', '不是数字'])).toBeUndefined();
    expect(parentPidOf(['--parent-pid'])).toBeUndefined();
    // 非正数在 POSIX 里有特殊含义（进程组／一切），当没给处置。
    expect(parentPidOf(['--parent-pid', '0'])).toBeUndefined();
  });
});

describe('盯着父进程', () => {
  it('父进程已经不在了就收场', async () => {
    let closed = 0;
    const stop = watchParent({
      pid: deadPid(),
      intervalMs: 5,
      onGone: () => {
        closed += 1;
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    stop();

    // 收场**只发生一次**：反复调收场路径会把还锁交还两遍、进程退两次。
    expect(closed).toBe(1);
  });

  it('父进程还活着就什么都不做', async () => {
    let closed = 0;
    const stop = watchParent({
      pid: process.pid,
      intervalMs: 5,
      onGone: () => {
        closed += 1;
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    stop();

    expect(closed).toBe(0);
  });

  it('停了就不再看——不许把一个定时器留在进程上', async () => {
    let closed = 0;
    const stop = watchParent({
      pid: deadPid(),
      intervalMs: 5,
      onGone: () => {
        closed += 1;
      },
    });
    stop();
    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(closed).toBe(0);
  });
});
