/**
 * 命令类工具在**不受限模式**下的那条显式分支（`topos-sandbox` D2）。
 *
 * ## 这条分支从前不存在，代价是「选了完全访问 = 一条命令都跑不了」
 *
 * D2 那句话是「`danger-full-access` 的消费者**根本不调用本接缝**，直接启动原命令行」，
 * 而 `assertConfinedPolicy` 的错误正文也写着「请在调用方以显式分支直接启动原命令行」。
 * 命令工具是这条接缝**唯一**的消费者，也就是那句话里的调用方——可它从来只做了前半句
 * （把不受限策略挡下来），后半句一个字都没写。
 *
 * 桌面端此前根本选不到这一档（界面到控制面有五道闸夹着），于是缺口一直不可达。
 * 那一档接通之后，用户实测拿到的是一段自相矛盾的输出：宿主先发一条
 * `RUN_UNCONFINED`（「这一轮命令不经沙箱」），紧接着每一次工具调用都以
 * `sandbox-mode-not-confinable` 收场，而那个码归 `never-ran`，第一次撞上就终止整轮。
 *
 * ## 本文件钉住的四件事
 *
 *  1. **启动的是原命令行**，且**沙箱接缝一次都没被问过**——绕过是调用方的分支，
 *     不是 provider 内部的条件判断，因此「`confine` 调用数为 0」才是它的证据；
 *  2. **执行完整性核对不适用**：没有后端，就没有「被报告的完整性」可核对。要求
 *     `full` 的部署不该因此在完全访问下一条命令都跑不了；
 *  3. **与沙箱无关的约束照旧生效**：超时、输出上限、环境表、退出码归因。
 *     「不进沙箱」不等于「什么约束都没有」——两条分支合流到**同一个**启动调用，
 *     各写一份的话超时与上限会各自漂移，而那种漂移没有任何测试会红；
 *  4. **环境表不随模式变**：不受限那条路拿到的就是装配点给的那一张，一个键都不多。
 *     理由见 `src/tools/bash.ts` 里那段裁决。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createBashTool, createPowerShellTool } from '@/tools';
import type { ToolContext } from '@/tools';

import { makeFixture, recordingSandbox, scriptedRunner, type Fixture } from './support';

let fixture: Fixture;

beforeEach(() => {
  fixture = makeFixture('bash-unconfined');
});

afterEach(() => {
  fixture.cleanup();
});

/** 把夹具的上下文换成不受限策略——用户在盾牌菜单里选「完全访问」之后的形态。 */
function unconfined(): ToolContext {
  return {
    ...fixture.ctx,
    policy: { mode: 'danger-full-access', workspaceRoot: fixture.root },
  };
}

describe('完全访问：命令直接启动，不经沙箱提供方', () => {
  it('启动的是原命令行，而不是包装后的 argv', async () => {
    const sandbox = recordingSandbox();
    const runner = scriptedRunner({ stdout: 'hi\n' });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox,
      shell: ['/bin/bash', '--norc', '-c'],
    });

    const result = await tool.execute({ command: 'echo hi' }, unconfined());

    expect(result.ok).toBe(true);
    expect(runner.requests[0]?.argv).toEqual(['/bin/bash', '--norc', '-c', 'echo hi']);
  });

  it('沙箱接缝一次都没被问过——绕过是调用方的分支，不是 provider 内部的条件判断', async () => {
    const sandbox = recordingSandbox();
    const runner = scriptedRunner();
    const tool = createBashTool({ requiredEnforcement: 'full', runner: runner.runner, sandbox });

    await tool.execute({ command: 'echo hi' }, unconfined());

    expect(sandbox.calls).toEqual([]);
  });

  /**
   * 本机连一个可用后端都没有时，受限那档抛 `SANDBOX_UNAVAILABLE`——而完全访问那档
   * 压根不问它，因此照跑。这正是这一档在桌面端唯一说得出的行为差别
   * （`run-driver.ts` 的 `commandCapabilityOf({ confinable: false })` 据此照装工具）。
   */
  it('本机没有任何沙箱后端时，完全访问这一档仍然跑得动', async () => {
    const runner = scriptedRunner({ stdout: 'hi\n' });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox({ unavailable: true }),
    });

    const result = await tool.execute({ command: 'echo hi' }, unconfined());

    expect(result.ok).toBe(true);
  });

  /**
   * **要核对的东西在这条路上不存在。**
   *
   * `checkEnforcement` 核对的是「后端报告的执行完整性」；没有后端就没有报告。
   * 把它留在合流之后，要求 `full` 的部署（桌面宿主正是 `HOST_REQUIRED_ENFORCEMENT`）
   * 会在用户显式选择的完全访问下一条命令都跑不了——那是本轮修的这个 bug 的另一种形态。
   */
  it('要求 full 执行完整性的部署，在完全访问下照样跑得动命令', async () => {
    const runner = scriptedRunner({ stdout: 'hi\n' });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      // 后端只给得出 partial：受限那条路会被 `checkEnforcement` 拦下。
      sandbox: recordingSandbox({ enforcement: 'partial' }),
    });

    const result = await tool.execute({ command: 'echo hi' }, unconfined());

    expect(result.ok).toBe(true);
    expect(runner.requests).toHaveLength(1);
  });
});

describe('完全访问放开的只有沙箱那一层', () => {
  it('超时与输出上限照旧交给运行器，且模型给的超时仍被部署方的上限夹住', async () => {
    const runner = scriptedRunner();
    const tool = createBashTool({
      maxOutputBytes: 4096,
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
      timeoutMs: 5_000,
    });

    await tool.execute({ command: 'sleep 60', timeoutMs: 90_000 }, unconfined());

    expect(runner.requests[0]?.timeoutMs).toBe(5_000);
    expect(runner.requests[0]?.maxOutputBytes).toBe(4096);
  });

  /**
   * **环境表不随模式变**（裁决见 `src/tools/bash.ts` 的 `planLaunch`）。
   *
   * 想反的那句话是「都完全访问了还挡什么」。挡的是**凭证**：`TOPOS_MODEL_API_KEY`
   * 一类真的躺在宿主环境里，而模型能把它发到哪儿，在不受限这一档只会更宽——
   * 三个后端本来就都不限制出网，不受限连文件边界都没有。
   *
   * 这条断言**只钉「同一次装配给出的表，两条分支拿到同一张」**，不钉那张表长什么样：
   * 它由 `buildAgentProcessEnv` 造，怎么造（现在是「整份宿主环境减去像凭证的键名与
   * `TOPOS_*`」的擦除式）是另一件事、另一刀，对三档一视同仁。写死表的内容会让那一刀
   * 无谓地变红。
   */
  it('拿到的仍是装配点给的那张表，不会因为不受限就多出宿主环境里的键', async () => {
    const runner = scriptedRunner();
    const tool = createBashTool({
      env: { PATH: '/usr/bin:/bin', TOPOS_RUNTIMES: 'node=/usr/bin/node' },
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    await tool.execute({ command: 'env' }, unconfined());

    expect(runner.requests[0]?.env).toEqual({
      PATH: '/usr/bin:/bin',
      TOPOS_RUNTIMES: 'node=/usr/bin/node',
    });
  });

  /**
   * **没有后端，就没有后端的拒绝方言。**
   *
   * 给不受限那条路复用某个后端的 `denialSignatures`，一条恰好把那串字打进 stderr 的
   * 普通命令就会被说成「沙箱拦下了它」——而这一轮根本没有沙箱经手。
   *
   * ## 为什么这条断言不得不落在正文上
   *
   * 先只断了 `code`，**那个变异当场活了下来**：不受限是允许写的档位，于是
   * `deniedByReadOnly` 恒假，一次伪造的 `denied` 判决照样落回 `command-failed`。
   * 编造出来的那句话唯一的出口就是给模型的正文——有区分力的层就是它，不是错误码。
   * 而模型读到「沙箱拦下了你」会去换写法、去要权限，它真正该做的是读那条报错。
   *
   * **上面这段的后半句已经过期，留着是因为它记录了当初为什么要断正文。**
   * `sandbox-denied` 落地之后（`tools/types.ts`），`deniedByReadOnly` 恒假不再等于
   * "落回 `command-failed`"：可写档位里判出 `denied` 的话会落新那个码。于是下面
   * 那句 `code` 断言**重新有了区分力**——它现在是「`UNCONFINED_ORIGIN` 的拒绝方言
   * 是空表、因此不受限那条路判不出 denial」这个前提唯一的机检出口。
   * 两条断言都得留：正文那条守"不编沙箱拦截"，`code` 那条守"不误判 denial"。
   */
  it('命令自己失败仍归 command-failed，且不对模型编一次并不存在的沙箱拦截', async () => {
    const runner = scriptedRunner({ exitCode: 1, stderr: 'stub: denied\n' });
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    const result = await tool.execute({ command: 'grep nope file' }, unconfined());

    expect(result.code).toBe('command-failed');
    expect(result.exitCode).toBe(1);
    expect(result.output).not.toContain('沙箱');
  });

  /**
   * **两个门面是同一份实现，这条分支也不许分叉**（`topos-windows-runnable` D-W1）。
   * 用户实测撞上这个 bug 的正是 PowerShell 那一支。UTF-8 前奏与命令同处一个 argv
   * 元素，这一点在不受限下同样成立——它与沙箱无关。
   */
  it('PowerShell 那一支走同一条分支：直接启动，且前奏仍与命令同处一个 argv 元素', async () => {
    const sandbox = recordingSandbox();
    const runner = scriptedRunner({ stdout: 'hi\n' });
    const shell = ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-Command'];
    const tool = createPowerShellTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox,
      shell,
    });

    const result = await tool.execute({ command: 'Get-ChildItem' }, unconfined());

    expect(result.ok).toBe(true);
    expect(sandbox.calls).toEqual([]);
    expect(runner.requests[0]?.argv.slice(0, 2)).toEqual(shell);
    expect(runner.requests[0]?.argv).toHaveLength(3);
    expect(runner.requests[0]?.argv[2]?.endsWith('Get-ChildItem')).toBe(true);
  });
});
