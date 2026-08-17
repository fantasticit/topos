/**
 * **收场要收得干净，而且只收一次。**
 *
 * 两个此前接不上的地方：
 *
 *  1. **重复收场会把进程以非零码带走**。三条路（watchdog、SIGTERM、SIGINT）都是
 *     `void shutdownHost(...).then(() => process.exit(0))`，一个 `.catch` 都没有，
 *     也没有 once 闸。而 `server.close()` 第二次调用会带 `ERR_SERVER_NOT_RUNNING`
 *     回来 → 无人处理的 rejection → Node 22 打堆栈 + 非零退出。开发期 Ctrl-C
 *     按两下就能撞到，而日志看起来像一次崩溃——`stale-session-lock` 那套排障
 *     叙事恰恰靠"锁在不在盘上"来区分崩溃与正常退出。
 *
 *  2. **桌面端根本走不到信号那条路**。Rust 的 `Child::kill()` 在 Unix 上是
 *     `SIGKILL`、Windows 上是 `TerminateProcess`，两者都不可捕获。于是用户每一次
 *     正常关窗，sidecar 都被硬杀，`releaseSessionLocks` 一次都不跑，`main.ts` 的
 *     两个信号处理器在打包应用里是**死代码**。所以要有一条壳真的能用的关停通道：
 *     stdin 上的一行 `shutdown`。
 */
import { PassThrough } from 'node:stream';

import { describe, expect, it, vi } from 'vitest';

import { shutdownHost, watchShutdownLine } from '@/main.js';

function fakeParts() {
  const calls: string[] = [];
  return {
    calls,
    host: {
      releaseSessionLocks: async () => {
        calls.push('release');
      },
      dispose: () => {
        calls.push('dispose');
      },
    },
    listening: {
      close: async () => {
        calls.push('close');
        if (calls.filter((one) => one === 'close').length > 1) {
          throw new Error('ERR_SERVER_NOT_RUNNING');
        }
      },
    },
  };
}

describe('重复收场', () => {
  it('第二次是空操作，不抛', async () => {
    const parts = fakeParts();

    await shutdownHost(parts);
    await shutdownHost(parts);

    // 顺序不能换：先停止收连接，再还锁，最后拆运行时。
    expect(parts.calls).toEqual(['close', 'release', 'dispose']);
  });

  it('两条路同时收场也只走一遍', async () => {
    const parts = fakeParts();

    await Promise.all([shutdownHost(parts), shutdownHost(parts)]);

    expect(parts.calls.filter((one) => one === 'dispose')).toHaveLength(1);
  });
});

describe('壳能用的那条关停通道', () => {
  it('stdin 上来一行 shutdown 就收场', async () => {
    const input = new PassThrough();
    const done = vi.fn();

    watchShutdownLine(input, done);
    input.write('shutdown\n');
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });

    expect(done).toHaveBeenCalledTimes(1);
  });

  it('别的输入不当关停——一行日志不该把 sidecar 关掉', async () => {
    const input = new PassThrough();
    const done = vi.fn();

    watchShutdownLine(input, done);
    input.write('{"hello":1}\n');
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });

    expect(done).not.toHaveBeenCalled();
  });

  it('连来两行也只收场一次', async () => {
    const input = new PassThrough();
    const done = vi.fn();

    watchShutdownLine(input, done);
    input.write('shutdown\nshutdown\n');
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });

    expect(done).toHaveBeenCalledTimes(1);
  });
});
