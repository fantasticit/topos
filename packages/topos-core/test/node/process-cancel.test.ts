/**
 * 子进程端口的**中止通道**（`topos-work-tree` tasks 5.2 的前置条件）。
 *
 * 后台作业要求"取消后进程真的没了"，而不是把工作项标成已取消、进程继续在那儿烧 CPU。
 * 端口此前只有"跑到结束或超时"两条出路，于是本文件先把中止这条路钉下来。
 *
 * **用真子进程**：假运行器能证明的只是"我们记得调用了某个方法"，而这条性质的全部
 * 内容恰恰是"操作系统层面那个进程没了"。
 */
import { describe, expect, it } from 'vitest';

import { createNodeProcessRunner } from '@/node/process-runner';

const runner = createNodeProcessRunner();

/**
 * 一个不会自己结束的进程：只有被杀才会停。
 *
 * 用 `process.execPath` 而不是字面量 `node`：本端口**不与宿主环境合并**（凭证不进
 * 受限进程），于是 env 里没有 PATH，写 `node` 会 spawn 失败——而 spawn 失败同样
 * 满足"退出码为空"，用例会因为一个完全无关的原因变绿。
 */
function sleeper(seconds: number): readonly string[] {
  return [process.execPath, '-e', `setTimeout(() => {}, ${seconds * 1000})`];
}

describe('子进程端口的中止通道', () => {
  it('中止之后进程真的结束了，而不是留在那儿跑', async () => {
    const controller = new AbortController();
    const started = Date.now();

    const pending = runner.run({
      argv: sleeper(30),
      cwd: process.cwd(),
      env: {},
      // 超时上限远大于本用例的耐心：**结束必须是中止带来的**，不是超时兜的底。
      timeoutMs: 60_000,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 50);
    const result = await pending;

    // 三条合起来才是"被中止"：很快就回来了、不是超时、也不是正常退出。
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(result.timedOut).toBe(false);
    expect(result.exitCode).toBeNull();
    // spawn 起来过：否则"退出码为空"只是说明它压根没启动。
    expect(result.spawnError).toBeUndefined();
  }, 20_000);

  it('中止发生在启动之前时同样收得住，不会留下一个没人管的进程', async () => {
    const controller = new AbortController();
    controller.abort();

    const result = await runner.run({
      argv: sleeper(30),
      cwd: process.cwd(),
      env: {},
      timeoutMs: 60_000,
      signal: controller.signal,
    });

    expect(result.exitCode).toBeNull();
    expect(result.spawnError).toBeUndefined();
  }, 20_000);

  it('不给中止通道时行为一字不变——既有调用方一处都不用改', async () => {
    const result = await runner.run({
      argv: [process.execPath, '-e', 'process.stdout.write("ok")'],
      cwd: process.cwd(),
      env: {},
      timeoutMs: 10_000,
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('ok');
    expect(result.timedOut).toBe(false);
  }, 20_000);
});
