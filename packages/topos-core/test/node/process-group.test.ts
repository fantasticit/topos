/**
 * 子进程端口为**长驻进程**多出来的两件事：只走增量交付、放进自己的进程组。
 *
 * 两条都**用真子进程**证明：假运行器能证明的只是"我们记得传了那个字段"，而这两条
 * 性质的全部内容分别是"进程没有被上限收走"与"操作系统层面那一整组都没了"。
 */
import { describe, expect, it } from 'vitest';

import { createNodeProcessRunner } from '@/node/process-runner';

const runner = createNodeProcessRunner();

/** 轮询到条件成立为止。`setTimeout` 只当 tick 用，不做固定墙钟等待。 */
async function until(condition: () => boolean, what: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error(`等了 ${String(timeoutMs)}ms，${what} 仍未发生。`);
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 20);
    });
  }
}

/** 这个 pid 此刻还在不在。信号 0 只做存在性探测，不真的送信号。 */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('子进程端口 · 长驻形态', () => {
  it('只走增量交付时，撞上输出上限也不把进程收走——服务不该因为日志写多了停机', async () => {
    const controller = new AbortController();
    let seen = '';

    const pending = runner.run({
      argv: [process.execPath, '-e', 'setInterval(() => process.stdout.write("tick\\n"), 5)'],
      cwd: process.cwd(),
      env: {},
      timeoutMs: 60_000,
      // 一个小到必然被撞穿的上限：不加 `streamOnly` 的话，进程会在这里被杀掉。
      maxOutputBytes: 16,
      streamOnly: true,
      signal: controller.signal,
      onOutput: (chunk) => {
        seen += chunk;
      },
    });

    // 攒到远超上限的量还活着，才说明"上限没有把它收走"。
    await until(() => seen.length > 200, '输出攒到远超上限');
    controller.abort();
    const result = await pending;

    expect(result.outputTruncated).toBe(false);
    // 全文不在端口里累积：`stdout` 恒为空，尾巴由调用方自己守。
    expect(result.stdout).toBe('');
  }, 30_000);

  it.skipIf(process.platform === 'win32')(
    '收走的是整个进程组：壳派生出去的孙进程也没了，而不是端口仍被占着',
    async () => {
      const controller = new AbortController();
      let seen = '';

      const pending = runner.run({
        argv: [
          '/bin/bash',
          '--norc',
          '-c',
          `${process.execPath} -e 'setTimeout(() => {}, 60000)' & echo "gc=$!"; wait`,
        ],
        cwd: process.cwd(),
        env: {},
        timeoutMs: 60_000,
        detached: true,
        streamOnly: true,
        signal: controller.signal,
        onOutput: (chunk) => {
          seen += chunk;
        },
      });

      await until(() => /gc=\d+/.test(seen), '孙进程报出自己的 pid');
      const grandchild = Number(/gc=(\d+)/.exec(seen)?.[1]);
      expect(alive(grandchild)).toBe(true);

      controller.abort();
      await pending;
      await until(() => !alive(grandchild), '孙进程被连带收走');

      expect(alive(grandchild)).toBe(false);
    },
    30_000,
  );
});
