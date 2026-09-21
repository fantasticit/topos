/**
 * `Bash` 的后台那条路（`topos-sandbox-consent` A5）。
 *
 * 要守的性质只有一条，但它是全部：**后台与前台共用同一份启动计划**。两条路各写一份
 * 的话，沙箱包装、完整性核对、环境表会各自漂移，而那种漂移没有任何测试会红——
 * 本文件因此把「后台那条 argv 也是包装后的」钉死，而不只是断言"起来了"。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createBashTool } from '@/tools';
import { createBackgroundProcesses } from '@/tools/background';

import { pendingRunner } from './background-support';
import { makeFixture, recordingSandbox, type Fixture } from './support';

let fixture: Fixture;

beforeEach(() => {
  fixture = makeFixture('bash-background');
});

afterEach(() => {
  fixture.cleanup();
});

describe('Bash 起一条活过本轮的进程', () => {
  it('起完当场返回，不等这条进程跑完——它本来就不会跑完', async () => {
    const runner = pendingRunner();
    const background = createBackgroundProcesses();
    const tool = createBashTool({
      background,
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    /*
     * 这个 `await` 本身就是断言：替身那条 promise **永远不 settle**，工具但凡等它
     * 一下，本用例就是超时而不是失败。
     */
    const result = await tool.execute({ command: 'pnpm dev', runInBackground: true }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(background.list().map((entry) => [entry.command, entry.status])).toEqual([
      ['pnpm dev', 'running'],
    ]);
    // 模型下一轮要拿这个 id 去读输出，读不到 id 这条路就是断的。
    expect(result.output).toContain(background.list()[0]?.id ?? '<无>');
  });

  it('后台那条 argv 同样经沙箱包装，不是绕过接缝的第二条启动路径', async () => {
    const runner = pendingRunner();
    const sandbox = recordingSandbox();
    const tool = createBashTool({
      background: createBackgroundProcesses(),
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox,
    });

    await tool.execute({ command: 'pnpm dev', runInBackground: true }, fixture.ctx);

    expect(sandbox.calls).toHaveLength(1);
    expect(runner.seen[0]?.argv[0]).toBe('/usr/bin/stub-confine');
    expect(runner.seen[0]?.argv).toContain('pnpm dev');
  });

  it('后台与前台共用结构化 cwd 的解析结果', async () => {
    const runner = pendingRunner();
    const tool = createBashTool({
      background: createBackgroundProcesses(),
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });
    const file = fixture.file('apps/web/.keep', '');
    const expected = file.replace(/[/\\][^/\\]+$/, '');

    await tool.execute(
      { command: 'pnpm dev', cwd: 'apps/web', runInBackground: true },
      fixture.ctx,
    );

    expect(runner.seen[0]?.cwd).toBe(expected);
  });

  it('沙箱不可用时后台这条路一样起不来，进程根本没被启动', async () => {
    const runner = pendingRunner();
    const tool = createBashTool({
      background: createBackgroundProcesses(),
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox({ unavailable: true }),
    });

    const result = await tool.execute({ command: 'pnpm dev', runInBackground: true }, fixture.ctx);

    expect(result.code).toBe('sandbox-unavailable');
    expect(runner.seen).toEqual([]);
  });

  it('不受限档下后台起的是原命令行，与前台同一条分支', async () => {
    const runner = pendingRunner();
    const sandbox = recordingSandbox();
    const tool = createBashTool({
      background: createBackgroundProcesses(),
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox,
    });

    await tool.execute(
      { command: 'pnpm dev', runInBackground: true },
      { ...fixture.ctx, policy: { mode: 'danger-full-access', workspaceRoot: fixture.root } },
    );

    expect(sandbox.calls).toEqual([]);
    expect(runner.seen[0]?.argv[0]).toBe('/bin/bash');
  });

  /**
   * **起完那段回执也要上屏。**
   *
   * `Bash` 的后台分支是个早退分支（`bash.ts` 里 `planLaunch` 之后那一段），它压根走不到
   * 下面前台那条接 `context.progress` 的路。后果是用户在界面上看到一张「执行命令」卡片，
   * 展开只有入参——而"它起在了后台、进程还活着"这件事一个字都没说。
   *
   * 断言的是**同一个值**：发到通道里的与返回给模型的 `output` 逐字相同，不是界面上
   * 另拼的一份（「模型可见即已记录」：投影不得凭空拼接）。
   */
  it('起完那段回执同时发到进度通道，界面才说得出它起在了后台', async () => {
    const runner = pendingRunner();
    const seen: string[] = [];
    const tool = createBashTool({
      background: createBackgroundProcesses(),
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute(
      { command: 'pnpm dev', runInBackground: true },
      { ...fixture.ctx, progress: (text: string) => void seen.push(text) },
    );

    expect(seen).toEqual([result.output]);
  });

  it('装配点不接通道时后台照起不误', async () => {
    const runner = pendingRunner();
    const background = createBackgroundProcesses();
    const tool = createBashTool({
      background,
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute({ command: 'pnpm dev', runInBackground: true }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(background.list()).toHaveLength(1);
  });

  it('装配点没给注册表时，入参里没有这个字段，给了也照旧前台跑', async () => {
    const runner = pendingRunner();
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    expect(Object.keys(tool.inputSchema.properties)).not.toContain('runInBackground');
    void tool.execute({ command: 'pnpm dev', runInBackground: true }, fixture.ctx);
    // 前台那条路等的是进程结束，因此这里读到的一定是"起了一条前台的"。
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(runner.seen[0]?.timeoutMs).toBe(120_000);
  });

  it('装了注册表时入参里才有这个字段', () => {
    const tool = createBashTool({
      background: createBackgroundProcesses(),
      requiredEnforcement: 'full',
      runner: pendingRunner().runner,
      sandbox: recordingSandbox(),
    });

    expect(Object.keys(tool.inputSchema.properties)).toContain('runInBackground');
  });
});
