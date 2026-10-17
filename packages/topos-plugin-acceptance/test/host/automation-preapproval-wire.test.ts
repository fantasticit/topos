/**
 * **Wire：定时任务真的跑在收窄过的策略上。**
 *
 * ## 这份用例补的是一个实测存在过的空洞
 *
 * `parseUnattendedPreapproval` 是唯一造得出 `UnattendedPreapproval` 的地方，而在这次
 * 改动之前它**零产线调用者**：`ToolSuiteConfig.preapproval` 加好了、
 * `resolveSandboxPolicy` 的收窄分支写好了、`applyPreapproval` 也实现了，core 那侧还有
 * 一份用例守着它们——**那份用例自己构造入参**，于是宿主这一侧从来没有人构造过这个值。
 *
 * 后果不是"少了个特性"：`run-driver.ts` 把平台缺省（`defaultWritableRootsFor`）放进可写档的
 * 额外可写根，非 Windows 下那就是**整个 `$HOME`**。也就是说无人值守的
 * 定时任务跑在主目录可写的策略下，而界面（`automation-draft.ts` 的档位说明）已经反过来
 * 向用户逐字承诺了「这两处以外的位置（包括您的主目录）一律不可写入」。
 *
 * ## 判据落在"这次到底写得进哪儿"上
 *
 * 不是"某个函数被调过"：本文件让**真的模型**发一次 `Bash` 调用，接住沙箱接缝收到的
 * 那份策略——那是执行前最后一个说得出边界的地方。起点是一条真的定时任务，走
 * `loop` → `dispatch` → `host.submit` → `defaultDriver` 整条产线路径。
 *
 * **负控制不可省**：一次交互式提交的可写集合必须照旧含主目录。少了它，上面那条会因为
 * "收窄总是发生"而恒绿——那样它守的就不是接线。
 */
import { realpathSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import type {
  ConfinedArgv,
  ModelStreamChunk,
  ModelTransport,
  SandboxExecutionPolicy,
  SandboxSeam,
  TransportRequest,
} from '@topos/core';
import { parseUnattendedPreapproval } from '@topos/core';
import { writableRootsByModeFor } from '@topos/core/deploy';

import { createAutomationDispatch } from '@topos/plugin-automation/node/dispatch';
import { startScheduleLoop } from '@topos/plugin-automation/node';
import type { AutomationTask } from '@topos/plugin-automation';
import { automationStoreFor } from '@topos/plugin-automation/node/host-state';
import type { ToposHost } from '@/host.js';
import { createPluginPlatformContext } from '@/plugin-platform-context.js';
import { runtimeAccessOf } from '@/run-driver.js';

import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 2026-06-01T12:00:00Z。任务的锚点与墙钟都钉在这里。 */
const T0 = Date.UTC(2026, 5, 1, 12, 0, 0);

/**
 * 一个真的能包出命令行的接缝，**只是它什么都不限制**，并且把收到的每一份策略留下来。
 *
 * 要的不是"沙箱不可用"那条路。这里要的恰恰相反：接缝接得上、`Bash` 装得上、命令真的
 * 被包一次——包的那一刻手里那份策略，就是这次运行的边界本身。
 */
function capturingSandbox(): { seam: SandboxSeam; policies: SandboxExecutionPolicy[] } {
  const policies: SandboxExecutionPolicy[] = [];
  return {
    policies,
    seam: {
      confine: (argv, policy): ConfinedArgv => {
        policies.push(policy as SandboxExecutionPolicy);
        return {
          backend: 'test-capturing',
          argv: [...argv],
          // 宿主要求的是 `partial`；给 `full` 才不会在核对那一步先被挡下来。
          enforcement: 'full',
          denialSignatures: [],
          runnerFailureRules: [],
        };
      },
    },
  };
}

/**
 * 这次运行的那份策略。
 *
 * **按 `sessionId` 挑**：`execConfigOf` 起手会拿一份没有会话标识的合成策略去探接缝
 * （`sandboxUsable`），把它算进来就等于拿探针的边界冒充运行的边界。
 */
function policyOfRun(
  policies: readonly SandboxExecutionPolicy[],
  sessionId: string,
): SandboxExecutionPolicy {
  const found = policies.find((one) => one.sessionId === sessionId);
  if (found === undefined) {
    throw new Error(`会话 ${sessionId} 的那次运行没有把任何策略交给沙箱接缝`);
  }
  return found;
}

/** 一开口就要跑命令的端点，随后闭嘴——重复同一个调用会把用例挂死。 */
function bashCallingTransport(): ModelTransport {
  let asked = false;
  return {
    id: 'bash-calling',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm1' };
      if (asked) {
        yield { type: 'text_delta', text: '好了' };
        yield { type: 'stop', reason: 'end_turn' };
        yield { type: 'usage', usage: USAGE };
        return;
      }
      asked = true;
      yield { type: 'tool_call_start', callId: 'c1', name: 'Bash' };
      yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{"command":"echo hi"}' };
      yield { type: 'tool_call_end', callId: 'c1' };
      yield { type: 'stop', reason: 'tool_use' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/**
 * 等这条会话跑完。**判据是"见过 `running` 之后又见到 `idle`"**，不是睡一觉再看。
 *
 * 返回的是一个已经挂好监听的等待句柄：监听必须在提交**之前**挂上，一次当场失败的
 * 运行会在提交返回之前就把 `idle` 发完。
 */
function settledRun(host: ToposHost, sessionId: string): Promise<void> {
  let started = false;
  let done = (): void => undefined;
  const settled = new Promise<void>((resolve) => {
    done = resolve;
  });
  host.onEnvelope((envelope) => {
    if (envelope.type !== 'status' || envelope.sessionId !== sessionId) {
      return;
    }
    if (envelope.phase === 'running') {
      started = true;
    } else if ((envelope.phase === 'idle' || envelope.phase === 'error') && started) {
      done();
    }
  });
  return settled;
}

function taskOf(overrides: Partial<AutomationTask> = {}): AutomationTask {
  return {
    taskId: 'nightly',
    name: '每日汇总',
    enabled: true,
    workspaceId: 'w1',
    prompt: '跑一条命令',
    approvedMode: 'workspace-write',
    networkRead: false,
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'once', atEpochMs: T0 },
    ...overrides,
  };
}

/** 走真路径触发一次定时任务，返回它那条会话的标识。 */
async function fireTask(host: ToposHost): Promise<string> {
  const store = automationStoreFor(host);
  await store.writeTask(taskOf());
  const sessionId = `auto-nightly-${String(T0)}`;
  const settled = settledRun(host, sessionId);
  const loop = startScheduleLoop({
    store,
    now: () => T0,
    dispatch: createAutomationDispatch(createPluginPlatformContext(host)),
    tickIntervalMs: 30_000,
    // 不排任何东西：本文件靠 `tick()` 手动推一拍。
    schedule: () => () => undefined,
    onRoundComplete: () => undefined,
  });
  try {
    await loop.tick();
    await settled;
  } finally {
    loop.stop();
  }
  return sessionId;
}

describe('无人值守的运行写不进主目录', () => {
  /**
   * **这条是那个口子的正面证据。**
   *
   * 把 `run-driver.ts` 里那句 `...(submit.preapproval === undefined ? … : { preapproval })`
   * 换回无条件的 `approvedMode`，这条当场红——而在这次改动之前它是绿的。
   */
  it('定时任务触发的那次运行：主目录进不了可写集合', async () => {
    const sandbox = capturingSandbox();
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);

        const sessionId = await fireTask(host);

        const policy = policyOfRun(sandbox.policies, sessionId);
        expect(policy.extraWritableRoots ?? []).not.toContain(host.process.homedir);
        // 收窄之后**一个额外可写根都不剩**，只余工作区与临时区。
        expect(policy.extraWritableRoots ?? []).toEqual([]);
      },
      { sandbox: sandbox.seam, transport: bashCallingTransport() },
    );
  });

  /**
   * **负控制。** 交互式提交那条路一个字都不许变：那些路上有人可问，收窄既无必要，
   * 也会把 `npm install` / pip / cargo 全部撞回 `EPERM`（放宽当初正是为它们做的）。
   */
  it('用户手动提交的那次运行：主目录照旧在可写集合里', async () => {
    const sandbox = capturingSandbox();
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('s-manual', 'w1');
        const settled = settledRun(host, 's-manual');

        await host.submit('s-manual', '跑一条命令', 'workspace-write');
        await settled;

        const policy = policyOfRun(sandbox.policies, 's-manual');
        /*
         * 比的是**规范化之后**那一份：`resolveSandboxPolicy` 把每个根都过一遍
         * `realpath`，而 macOS 的临时目录本身就是 `/private/var` 的软链。拿没解析过的
         * 那一串去比会得到一条与预批准毫无关系的红。
         */
        expect(policy.extraWritableRoots ?? []).toContain(
          realpathSync.native(host.process.homedir),
        );
      },
      { sandbox: sandbox.seam, transport: bashCallingTransport() },
    );
  });

  /**
   * 这台机器上那条放宽确实存在。
   *
   * 少了这一条，上面两条会在一个平台缺省恒为空表的平台上双双恒绿——测的就不再是收窄，
   * 而是"这个平台压根没有额外可写根"。主目录只进可写档，上面两条用的正是可写档。
   */
  it('宿主确实把主目录当可写档的额外可写根传了进去——否则上面两条恒等', async () => {
    await withHost(async (host) => {
      const roots = writableRootsByModeFor({
        platform: process.platform,
        homedir: host.process.homedir,
      });
      expect([
        roots.workspaceWrite.includes(host.process.homedir),
        roots.readOnly.includes(host.process.homedir),
      ]).toEqual([true, false]);
    });
  });
});

/**
 * **模式来源不许撒谎。**
 *
 * 预批准喂进来的确实是一个"已批准的模式"，但把它记成 `approval` 会让一个**从未有人
 * 点头**的运行在日志里写着"用户批准的"。`SANDBOX_MODE_SOURCES` 存在的全部理由就是
 * 回答「这次为什么是可写的」，让它撒一次谎等于把它废掉。
 *
 * 判据落在 `runtimeAccessOf` 交出去的那两格上：`resolveSandboxPolicy` 的
 * `pickMode` 取 `approvedMode` 优先，因此**两个都给等于没给预批准**。
 */
describe('两格互斥：给了预批准就不许再冒充"用户当场点了头"', () => {
  /**
   * 入参这份预批准**走真的解析层**，不是一个拼出来的对象字面量。
   *
   * 从前这里就是一句 `{ approvedMode: 'workspace-write', allowedViolations: [] }`，
   * 而它当时编译得过——`UnattendedPreapproval` 那时是个没有品牌的普通 interface。
   * 那一处是本仓「解析层的三道闸只在走那条路时成立」这句话唯一的反例现场。品牌落地后
   * 它编译不过了，而正确的修法不是补一句 `as`：这条用例要的本来就只是"一份合法的
   * 预批准"，那就照产线的做法造一份（`dispatch.ts` 的 `preapprovalOf` 一字不差地
   * 走同一个函数）。
   */
  it('自动化那条路只给 preapproval，不给 approvedMode', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');

      const access = runtimeAccessOf(
        host,
        workspace.scope.root,
        {
          sessionId: 's1',
          text: '干活',
          at: 1,
          sandboxMode: 'workspace-write',
          preapproval: parseUnattendedPreapproval({
            approvedMode: 'workspace-write',
            allowedViolations: [],
          }),
        },
        writableRootsByModeFor({ platform: process.platform, homedir: host.process.homedir }),
      );

      expect([access.preapproval === undefined, access.approvedMode]).toEqual([false, undefined]);
    });
  });

  it('交互式那条路只给 approvedMode，不给 preapproval', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');

      const access = runtimeAccessOf(
        host,
        workspace.scope.root,
        { sessionId: 's1', text: '干活', at: 1, sandboxMode: 'workspace-write' },
        writableRootsByModeFor({ platform: process.platform, homedir: host.process.homedir }),
      );

      expect([access.preapproval, access.approvedMode]).toEqual([undefined, 'workspace-write']);
    });
  });
});
