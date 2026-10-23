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

/**
 * 等一个条件成立。**不许"睡 N 毫秒然后直接断言"**（`control/rules/coding-standards.md`）：
 * 那种写法在慢机器上是假红、在快机器上什么都没证明。
 */
async function waitFor(label: string, ready: () => boolean): Promise<void> {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > 5_000) {
      throw new Error(`等「${label}」超时`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
}

function fakeParts() {
  const calls: string[] = [];
  return {
    calls,
    host: {
      closePluginDataScopes: async () => {
        calls.push('scopes');
      },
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

    // 顺序不能换：先停止收连接，再排空插件作用域、还锁，最后拆运行时。
    expect(parts.calls).toEqual(['close', 'scopes', 'release', 'dispose']);
  });

  it('两条路同时收场也只走一遍', async () => {
    const parts = fakeParts();

    const first = shutdownHost(parts);
    const second = shutdownHost(parts);

    expect(second).toBe(first);
    await Promise.all([first, second]);

    expect(parts.calls.filter((one) => one === 'dispose')).toHaveLength(1);
  });

  it('插件作用域关闭失败仍继续还锁与拆宿主，并在最后报告失败', async () => {
    const parts = fakeParts();
    parts.host.closePluginDataScopes = async () => {
      parts.calls.push('scopes');
      throw new Error('SCOPE_CLOSE_FAILED');
    };

    await expect(shutdownHost(parts)).rejects.toMatchObject({
      errors: [expect.objectContaining({ message: 'SCOPE_CLOSE_FAILED' })],
    });

    expect(parts.calls).toEqual(['close', 'scopes', 'release', 'dispose']);
  });

  it('等待宿主异步 disposer 完成后才报告关停结束', async () => {
    let release!: () => void;
    const disposed = new Promise<void>((resolve) => {
      release = resolve;
    });
    const parts = fakeParts();
    parts.host.dispose = () => {
      parts.calls.push('dispose');
      return disposed;
    };
    let settled = false;
    const closing = shutdownHost(parts).then(() => {
      settled = true;
    });

    await vi.waitFor(() => expect(parts.calls).toContain('dispose'));
    expect(settled).toBe(false);
    release();
    await closing;
    expect(settled).toBe(true);
  });
});

describe('壳能用的那条关停通道', () => {
  it('stdin 上来一行 shutdown 就收场', async () => {
    const input = new PassThrough();
    const done = vi.fn();

    watchShutdownLine(input, done);
    input.write('shutdown\n');
    await waitFor('收场回调', () => done.mock.calls.length > 0);

    expect(done).toHaveBeenCalledTimes(1);
  });

  it('别的输入不当关停——一行日志不该把 sidecar 关掉', async () => {
    const input = new PassThrough();
    const done = vi.fn();

    watchShutdownLine(input, done);
    /*
     * 负向断言拿不到"条件成立"这个信号，只能给它一个真实的机会去出错：
     * **先送一行会触发的**，等它触发之后，再看那行不该触发的有没有把计数加上去。
     * 这样它就不再依赖某个固定的毫秒数。
     */
    input.write('{"hello":1}\n');
    const other = vi.fn();
    const second = new PassThrough();
    watchShutdownLine(second, other);
    second.write('shutdown\n');
    await waitFor('对照通道收场', () => other.mock.calls.length > 0);

    expect(done).not.toHaveBeenCalled();
  });

  it('连来两行也只收场一次', async () => {
    const input = new PassThrough();
    const done = vi.fn();

    watchShutdownLine(input, done);
    input.write('shutdown\nshutdown\n');
    await waitFor('收场回调', () => done.mock.calls.length > 0);
    // 再等一拍：要证明的是"第二行没有再触发一次"，而不是"第一行触发了"。
    await waitFor('一拍', () => true);

    expect(done).toHaveBeenCalledTimes(1);
  });
});
