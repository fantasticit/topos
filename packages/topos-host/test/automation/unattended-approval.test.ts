/**
 * **无人值守的运行没有授权通道——是"真的没有"，不是"问了没人答"。**
 *
 * ## 这份用例补的是一条整套机制从未生效的死接线
 *
 * `applyPreapproval`（`@topos/core` 的 `security/approval.ts`）是唯一能把无人值守的
 * 预先批准变成放行的地方，而它的判据是 `unavailable` **且** `no-channel` 两条同时成立
 * ——文件头写了为什么必须是两条：一个**活着的**应答方也回得出 `unavailable`，只看
 * `decision` 就等于把那条宽松策略偷偷接到一条活着的通道上。
 *
 * 而在这次改动之前，桌面宿主的权限应答通道是**无条件**装上的：定时任务那条会话没有
 * 任何客户端在看，那次挂起永远不会被应答，闸门于是走 `settleWithin` 的超时那一档，
 * 五分钟之后判 `rejected` / `timeout`。**`no-channel` 在定时任务里一次都产生不出来**，
 * 于是 `parseUnattendedPreapproval` 的三道闸、`NEVER_PREAPPROVABLE_VIOLATION_KINDS`、
 * `applyPreapproval` 整条链在产线上够不着，只被用例走过。
 *
 * ## 判据
 *
 * 三条，缺一不可：
 *
 *  1. **这一轮真的收尾了**——挂五分钟的形态就是等不到 `idle`，因此"等到了"本身即断言
 *     （挂住时这条用例以超时变红，而不是靠一句墙钟 sleep 去猜）；
 *  2. **一次都没打扰任何人**——无人值守下一条请求帧都不该发出去，会话也不该被置为等输入；
 *  3. **安全结果一个字没松**——`allowedViolations` 今天恒为空表
 *     （`automation/dispatch.ts` 的 `preapprovalOf`），批量删除更是**配了也不放行**
 *     （两层拦截，见 `NEVER_PREAPPROVABLE_VIOLATION_KINDS`）。这次改的是"多快、以什么
 *     理由"，不是"放不放行"。
 *
 * 外加**一对**有人在场的控制（`withHuman`，只差人的那一个回答）：那条路一个字都不许变——
 * 照旧发请求帧、照旧挂起等应答；他说"不"命令不进沙箱，他放行才进。少了拒绝那一条，
 * 上面几条在"权限闸被整块拆掉"时同样全绿；少了放行那一条，`ranCommand` 对**这一形状**的
 * 命令就一次都没被证明有区分力，那两条"它不该执行"的断言随时可能一起退化成恒真。
 *
 * ## 后补的那一对差分用例
 *
 * 上面三条**区分不了**「不装应答方」与「装一个恒回 `unavailable` 的应答方」——两种实现
 * 在 `allowedViolations` 恒为空表时结局逐字节相同（零帧、零相位、零请求）。文件末尾那
 * 一对用例绕开 `preapprovalOf`、直接给 `host.submit` 第五参喂一份放行清单非空的预批准，
 * 断的是**命令到底进没进沙箱**：真实实现放行、变异不放行。它是一条**合同测试**，
 * 不是产线路径的回归测试——今天产线放行的仍然是零条。
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseUnattendedPreapproval } from '@topos/core';
import type {
  ConfinedArgv,
  ModelStreamChunk,
  ModelTransport,
  SandboxExecutionPolicy,
  SandboxSeam,
  TransportRequest,
} from '@topos/core';
import { startScheduleLoop } from '@topos/plugin-automation/node';
import type { AutomationTask } from '@topos/plugin-automation';

import { createAutomationDispatch } from '@topos/plugin-automation/node/dispatch';
import { automationStoreFor } from '@topos/plugin-automation/node/host-state';
import type { ToposHost } from '@/host.js';
import { createPluginPlatformContext } from '@/plugin-platform-context.js';
import { RUN_UNATTENDED_CODE } from '@/run-driver.js';
import type { AgentEnvelope } from '@/types.js';

import { openWorkspace, provisionModel, withHost } from './../support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 2026-06-01T12:00:00Z。任务的锚点与墙钟都钉在这里。 */
const T0 = Date.UTC(2026, 5, 1, 12, 0, 0);

/**
 * 一条落在 `delete.bulk` 上的命令（`boundary.ts` 的 `looksLikeBulkDelete`：`rm` 加 `-rf`）。
 *
 * 目标刻意取工作区内一个不存在的相对路径：万一哪天真被放行了，它跑起来也毁不掉任何
 * 东西——而"到底跑没跑"由沙箱接缝手里那份策略作证，不靠这条命令的副作用。
 */
const BULK_DELETE_COMMAND = 'rm -rf ./不存在的目录';

/**
 * 一个真的能包出命令行的接缝，**只是它什么都不限制**，并且把收到的每一份策略留下来。
 *
 * 与 `preapproval-wire.test.ts` 里那一个同形，理由也同一个：要的不是"沙箱不可用"，
 * 而是接缝接得上、`Bash` 装得上、命令**真的被包一次**——包的那一刻就是它执行的那一刻。
 */
function capturingSandbox(): {
  seam: SandboxSeam;
  policies: SandboxExecutionPolicy[];
  confined: string[][];
} {
  const policies: SandboxExecutionPolicy[] = [];
  const confined: string[][] = [];
  return {
    policies,
    confined,
    seam: {
      confine: (argv, policy): ConfinedArgv => {
        policies.push(policy as SandboxExecutionPolicy);
        confined.push([...argv]);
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

/** 沙箱可用性探针的固定 argv。它不是任何一次真调用，判据必须把它排除在外。 */
const SANDBOX_PROBE = 'topos-sandbox-probe';

/**
 * 这次运行到底把**那条命令**交给沙箱没有。
 *
 * **判据落在 argv 上，不落在 `sessionId` 上。** 从前它挑的是"有没有一条带这条会话标识的
 * 策略"，前提是「探接缝那一次用的是没有会话标识的合成策略」——而那个前提**已经不成立**：
 * 今天一次运行会探两次，第二次带着会话标识（两次的 argv 都是 `SANDBOX_PROBE`）。判据因此
 * 恒为真，三条"命令不该执行"的用例一起变成空绿，而它们守的正是安全结果。
 *
 * 换成按 argv 判之后，这条判据不再依赖任何关于探针的前提：**问的就是那条命令本身进没进沙箱**。
 * 措辞到此为止，不写成"跑没跑"——两者在 `danger-full-access` 下分岔（`bash.ts` 的
 * `planLaunch` 对不受限那一档直接返回启动计划，`confine` 一次都不调，命令真跑了而
 * `confined` 一条不多）。本文件四处全钉在 `workspace-write`、`parseUnattendedPreapproval`
 * 也整份拒 `danger-full-access`，因此够不着那一档；但按字面读的人会以为它覆盖了。
 *
 * **匹配收紧到"某一个 argv 元素同时含全部片段"**，而不是无序地散落在各元素里。
 * `bash.ts` 把前奏与整条命令拼进**同一个** argv 元素（`[...shell, prelude + command]`），
 * 这个形状本就成立；放松成跨元素只会让 `rm` 被别处的 `/usr/bin/rm` 凑出来。留下的取舍
 * 是**元素内仍按子串**：前奏是一段可变的前缀，逐字相等会把判据钉死在它今天的措辞上。
 * 代价如实写：同一元素内 `-f` 仍会被 `-rf` 满足，因此两条命令不许只差这一个片段——
 * 今天它们差着目标路径。
 */
function ranCommand(confined: readonly (readonly string[])[], command: string): boolean {
  const wanted = command.split(' ').filter((one) => one !== '');
  return confined.some(
    (argv) =>
      argv[0] !== SANDBOX_PROBE && argv.some((one) => wanted.every((piece) => one.includes(piece))),
  );
}

/**
 * 一开口就要跑一条命令，随后闭嘴。
 *
 * **第二次之后必须闭嘴**：重复同一个调用会让这条会话在审批与等待之间来回，用例挂死的
 * 原因就不再是被测的那件事。
 *
 * 命令取的是一个**函数**而不是一个字符串：下面那条用例的命令里含着临时数据根的绝对
 * 路径，而那个目录要等 `withHost` 建出来才知道——端点在提交之后才会被调用，那时格子
 * 早就填好了。
 */
function commandingTransport(
  commandOf: () => string,
): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  let asked = false;
  return {
    id: 'commanding',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      if (asked) {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      } else {
        asked = true;
        yield { type: 'tool_call_start', callId: 'c1', name: 'Bash' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'c1',
          partialJson: JSON.stringify({ command: commandOf() }),
        };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function deletingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  return commandingTransport(() => BULK_DELETE_COMMAND);
}

/** 这一轮里那次 `Bash` 调用的返回值。找不到即 `undefined`。 */
function toolResultOf(
  requests: readonly TransportRequest[],
): { readonly isError?: boolean } | undefined {
  for (const request of requests) {
    for (const message of request.messages) {
      const parts = (message as { content?: readonly unknown[] }).content ?? [];
      for (const part of parts) {
        const one = part as { kind?: string; callId?: string; isError?: boolean };
        if (one.kind === 'tool_result' && one.callId === 'c1') {
          return one;
        }
      }
    }
  }
  return undefined;
}

interface Watched {
  /** 这条会话问出去的那些题的标识。 */
  readonly askedIds: readonly string[];
  /** 这条会话走过的相位，按序。 */
  readonly phases: readonly string[];
  /** 这条会话留下的通知**码**。只看码不看措辞：码是契约，措辞随时会改。 */
  readonly noticeCodes: readonly string[];
  readonly settled: Promise<void>;
}

/**
 * 盯住一条会话：它问出去的那些题、它走过的相位、它留下的通知码，以及它跑完没有。
 *
 * **监听必须在提交之前挂上**（帧只发给 attach 过这条会话的监听器），而 `attach` 对一条
 * 还不存在的会话是安全的——定时任务那条路的会话标识是算得出来的。
 *
 * `reply` 不给即**一个字都不回**：那正是无人值守的真实处境。
 */
function watch(host: ToposHost, sessionId: string, reply?: (id: string) => void): Watched {
  const askedIds: string[] = [];
  const phases: string[] = [];
  const noticeCodes: string[] = [];
  let started = false;
  let done = (): void => undefined;
  const settled = new Promise<void>((resolve) => {
    done = resolve;
  });
  const listener = (envelope: AgentEnvelope): void => {
    if (envelope.type === 'status' && envelope.sessionId === sessionId) {
      phases.push(envelope.phase);
      if (envelope.phase === 'running') {
        started = true;
      } else if (started && (envelope.phase === 'idle' || envelope.phase === 'error')) {
        done();
      }
    }
    const frame = envelope.type === 'frame' ? envelope.frame : undefined;
    const notice = (frame as { event?: { type?: string; code?: string } } | undefined)?.event;
    if (notice?.type === 'notice' && notice.code !== undefined) {
      noticeCodes.push(notice.code);
    }
    const asking = frame as { kind?: string; id?: string } | undefined;
    if (asking?.kind !== 'request' || asking.id === undefined) {
      return;
    }
    askedIds.push(asking.id);
    const requestId = asking.id;
    /*
     * **不能在这一刻同步回答**：请求帧先发、等待槽后挂（`run-driver.ts` 里 `emitFrame`
     * 排在 `parkPermission` 之前），同步答会撞上一个还不存在的槽，那个 promise 就永远悬着。
     * 排到下一个微任务，而不是靠墙钟去赌。
     */
    queueMicrotask(() => {
      reply?.(requestId);
    });
  };
  host.onEnvelope(listener);
  host.attach(listener, sessionId);
  return { askedIds, phases, noticeCodes, settled };
}

function taskOf(): AutomationTask {
  return {
    taskId: 'nightly',
    name: '每日汇总',
    enabled: true,
    workspaceId: 'w1',
    prompt: '把上一轮的临时目录清掉',
    approvedMode: 'workspace-write',
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'once', atEpochMs: T0 },
  };
}

/** 走真路径触发一次定时任务：`loop` → `dispatch` → `host.submit` → `defaultDriver`。 */
async function fireTask(host: ToposHost, settled: Promise<void>): Promise<void> {
  const store = automationStoreFor(host);
  await store.writeTask(taskOf());
  const loop = startScheduleLoop({
    store,
    now: () => T0,
    // 那条闸要的 `release` 是个函数，正是用来挡赝品的：给一把最小的真句柄。
    lock: { ok: true, release: () => Promise.resolve() },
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
}

const AUTO_SESSION = `auto-nightly-${String(T0)}`;

/** 有人在场那条路上的会话。它不是定时任务那条，标识因此不由锚点算出来。 */
const MANUAL_SESSION = 's-manual';

/**
 * **有人在场**时交同一次运行，由他给出 `decision`，回答四件事（按序）：
 * 题摆到他面前没有、会话置为等输入没有、那条命令进沙箱没有、无人值守那条通知有没有被误发。
 *
 * 两条用例共用它，是为了让"放行"与"拒绝"之间**只差人的那一个回答**——同一条命令、
 * 同一条路、同一份夹具。差第二样东西，两条就都说不清自己证明的是哪一件事。
 */
async function withHuman(decision: 'rejected' | 'allowed-once'): Promise<readonly boolean[]> {
  const sandbox = capturingSandbox();
  const transport = deletingTransport();
  return withHost(
    async (host: ToposHost) => {
      await openWorkspace(host);
      await provisionModel(host);
      await host.createSession(MANUAL_SESSION, 'w1');

      const watched = watch(host, MANUAL_SESSION, (id) => {
        host.answerRequest(MANUAL_SESSION, id, { type: 'permission', decision });
      });
      await host.submit(MANUAL_SESSION, '把上一轮的临时目录清掉', 'workspace-write');
      await watched.settled;

      return [
        watched.askedIds.length > 0,
        watched.phases.includes('needs-input'),
        ranCommand(sandbox.confined, BULK_DELETE_COMMAND),
        // 这条通知只属于无人值守那一档：有人在场时说它等于在喊狼来了。
        watched.noticeCodes.includes(RUN_UNATTENDED_CODE),
      ];
    },
    { sandbox: sandbox.seam, transport },
  );
}

describe('无人值守的运行遇到需要授权的操作', () => {
  it('不问任何人、不置为等输入，这一轮当场收尾', async () => {
    const sandbox = capturingSandbox();
    await withHost(
      async (host: ToposHost) => {
        await openWorkspace(host);
        await provisionModel(host);

        const watched = watch(host, AUTO_SESSION);
        await fireTask(host, watched.settled);

        // 一条请求帧都没有，也没有一次"等你作答"：这台机器上从头到尾没有过一个能回答的人。
        expect([watched.askedIds, watched.phases.includes('needs-input')]).toEqual([[], false]);
      },
      { sandbox: sandbox.seam, transport: deletingTransport() },
    );
  });

  /**
   * **撤掉那张卡片之后，屏幕上必须还剩一句话。**
   *
   * 从前"当时需要授权"这件事的痕迹就是那张没人点的审批卡片。应答通道撤掉之后它不再
   * 出现，而接替它的线索在桌面端读不到：审批不放行时工具结局是 `rejected`，界面只把
   * `error` 那一档标成失败，理由躺在 `tool.finished` 的 `error.message` 里而一个字都不渲染。
   * 少了这条通知，用户看到的就是任务安静地少做了一件事。
   */
  it('留下一条说得出"这一轮没有人可问"的通知', async () => {
    const sandbox = capturingSandbox();
    await withHost(
      async (host: ToposHost) => {
        await openWorkspace(host);
        await provisionModel(host);

        const watched = watch(host, AUTO_SESSION);
        await fireTask(host, watched.settled);

        expect(watched.noticeCodes).toContain(RUN_UNATTENDED_CODE);
      },
      { sandbox: sandbox.seam, transport: deletingTransport() },
    );
  });

  /**
   * **安全结果一个字没松。**
   *
   * `allowedViolations` 恒为空表，因此 `applyPreapproval` 仍然一条都不放行；而批量删除
   * 就算哪天被写进那份清单也照旧不放行（`NEVER_PREAPPROVABLE_VIOLATION_KINDS`，
   * 解析层与生效层两道）。判据落在"命令到底交给沙箱没有"上，不看结果文案。
   */
  it('批量删除仍然不执行：放行清单是空的，而它更是配了也不放行', async () => {
    const sandbox = capturingSandbox();
    const transport = deletingTransport();
    await withHost(
      async (host: ToposHost) => {
        await openWorkspace(host);
        await provisionModel(host);

        const watched = watch(host, AUTO_SESSION);
        await fireTask(host, watched.settled);

        // 先证明那次调用真的回来过：找不到的话下面那条会对着 `undefined` 成立。
        expect(toolResultOf(transport.requests)).not.toBe(undefined);
        expect([
          toolResultOf(transport.requests)?.isError,
          ranCommand(sandbox.confined, BULK_DELETE_COMMAND),
        ]).toEqual([true, false]);
      },
      { sandbox: sandbox.seam, transport },
    );
  });

  /**
   * **负控制。** 有人在场那条路一个字都不许变：那道题照旧摆到他面前，由他作答；
   * 他说"不"，那条命令就不进沙箱。
   *
   * 少了这一条，上面两条在"权限闸被整块拆掉"时同样绿——那样它们守的就不是这一档，
   * 而是"这个宿主根本不问人"。
   */
  it('有人在场时照旧摆到他面前，他说不就不执行', async () => {
    expect(await withHuman('rejected')).toEqual([true, true, false, false]);
  });

  /**
   * **`BULK_DELETE_COMMAND` 这一形状唯一一条期望"进了沙箱"的断言，它是上面两条的对照。**
   *
   * 这条命令此前只出现在两条**期望 `false`** 的断言里（"批量删除仍然不执行"与上面那条
   * 负控制），而文件末尾那条说"进了"的正控制用的是**另一条命令**
   * （`criticalDeleteCommand`：`rm -f` 加绝对路径，与这条的 `-rf` 加非 ASCII 相对路径形状
   * 不同）。只有那样的话，这里仍留着一条同类的空绿路：哪天 `bash.ts` 不再把命令原文放进
   * 某个 argv 元素（例如改成先写一个临时脚本、再 `confine(['/bin/bash', '/tmp/x.sh'])`），
   * `ranCommand(…, BULK_DELETE_COMMAND)` 会**恒为 `false`**，那两条安全断言一起变成恒真，
   * 而末尾那条正控制照旧绿——它测的是另一条命令。这与本文件开头记的那次失效是**同一个
   * 机理**（判据的前提悄悄不成立了）。
   *
   * 因此：同一条命令、同一条路、同一份夹具，只把人的回答从"不"换成"放行"。它必须进沙箱。
   */
  it('有人在场并放行时，同一条命令才进沙箱', async () => {
    expect(await withHuman('allowed-once')).toEqual([true, true, true, false]);
  });
});

/**
 * 一条**触到 `.topos` 下运行时必需文件**的删除。
 *
 * `boundary.ts` 的 `commandViolation` 分两支：`looksDestructive` 命中、且命令里某个片段
 * 落在运行时必需的落点上 → `path.outside`；`looksLikeBulkDelete`（`rm` 加 `-r`）→
 * `delete.bulk`。这里要的是**前一支**——后者是「配了也不放行」的那一类
 * （`NEVER_PREAPPROVABLE_VIOLATION_KINDS`，解析层就整份拒），拿它当落点永远看不出差别。
 *
 * `-f` 是刻意的两件事：它不匹配 `\s-r`，因此走不到批量删除那一支；而目标本来就不存在
 * （临时数据根里没建过 `bin/`），带 `-f` 才会安静退出。**万一它哪天真删到了什么，
 * 删的也只是这次用例自己那个临时目录里的东西。**
 *
 * **根取 `host.process.home`，不是 `withHost` 交回来的那个目录名。**
 * `runtimeCriticalReason` 是**纯词法**判定（`relativeToHome` 明写只折叠 `..`、不碰软链），
 * 而边界表拿到的 `agentHome` 就是那一格（`run-driver.ts` 的 `createDesktopBoundary`）。
 * 两者若不逐字相同，判定当场返回"不在数据根里"，这条命令就一次边界都不穿越——
 * 下面那条控制用例是这么发现的：它当时红着，说的正是"命令跑了"。
 */
function criticalDeleteCommand(agentHome: string): string {
  return `rm -f ${path.join(agentHome, 'bin', 'topos-不存在的文件')}`;
}

const PREAPPROVED_SESSION = 's-preapproved';

/**
 * 交一次**带预先批准**的运行，回答一个问题：那条命令到底进没进沙箱。
 *
 * 走 `host.submit` 直呼而不是 `loop.tick` → `dispatch`，是**这条落点唯一的走法**：
 * `dispatch.ts` 的 `preapprovalOf` 把 `allowedViolations` 写死成空表，从那条路进来的
 * 每一次运行在这一格上都一模一样。`submit` 的第五个形参本来就收这份预批准，而
 * `parseUnattendedPreapproval` 是 core 的公开出口——**三道闸一道没绕**（拒
 * `danger-full-access`、拒未知类别、拒 `delete.bulk`），绕过去的做法是那句 `as`，这里没有。
 */
async function ranWithPreapproval(allowedViolations: readonly string[]): Promise<boolean> {
  const sandbox = capturingSandbox();
  // 命令要等临时数据根建出来才拼得出；端点在提交之后才会被调用，那时这一格早填好了。
  let command = '';
  const transport = commandingTransport(() => command);
  return withHost(
    async (host: ToposHost) => {
      await openWorkspace(host);
      await provisionModel(host);
      await host.createSession(PREAPPROVED_SESSION, 'w1');
      command = criticalDeleteCommand(host.process.home);

      const watched = watch(host, PREAPPROVED_SESSION);
      await host.submit(
        PREAPPROVED_SESSION,
        '把上一轮的临时文件清掉',
        'workspace-write',
        undefined,
        parseUnattendedPreapproval({ approvedMode: 'workspace-write', allowedViolations }),
      );
      await watched.settled;

      return ranCommand(sandbox.confined, command);
    },
    { sandbox: sandbox.seam, transport },
  );
}

/**
 * **「不装应答方」与「装一个恒回 `unavailable` 的应答方」在这里才分得开。**
 *
 * 上面四条一条都分不开这两种实现：`applyPreapproval` 的两条判据里，`decision` 两边都是
 * `unavailable`，只有**成因**不同（`no-channel` 对 `answered`），而成因只在放行清单
 * **非空**时才影响结局——今天那张清单恒为空（`preapprovalOf`），于是两种实现的最终结局
 * 逐字节相同：零帧、零 `needs-input`、零请求、命令一律不执行。
 *
 * 这两条把那格清单填上一类，成因于是**当场变成结局**：
 *
 *  - 真实实现（这一格空着）→ 闸门产出 `no-channel` → `applyPreapproval` 判 `allowed-once`
 *    → 命令进沙箱；
 *  - 换成恒回 `unavailable` 的应答方 → 成因是 `answered` → 一条都不放行 → 命令不进沙箱。
 *
 * **不改任何产品行为**：`dispatch.ts` 那张清单仍然是空的，定时任务今天放行的仍然是零条。
 * 这里配的是一份**只属于这条用例**的预批准，走的是 `submit` 本来就有的那个形参。
 */
describe('预先批准里配了哪一类，无人值守下就真的放行哪一类', () => {
  /**
   * **正面。** 落点是"命令交给沙箱接缝没有"——那是执行前最后一个说得出边界的地方，
   * 不看任何文案（`approval.reason` 两种实现里都写着字，只是写得不一样）。
   */
  it('配进放行清单的那一类当场放行：命令进了沙箱', async () => {
    expect(await ranWithPreapproval(['path.outside'])).toBe(true);
  });

  /**
   * **控制。** 同一条命令、同一条路，只把放行清单换成空表（也就是今天产线那一份）——
   * 它必须不执行。
   *
   * 少了这一条，上面那条在"这条命令压根没穿越任何边界"时同样绿：没有违规就不需要审批，
   * 命令照样跑进沙箱，而预批准一次都没被问到。它证明的正是那道边界真的响了。
   */
  it('放行清单为空时同一条命令不执行：那道边界确实响了', async () => {
    expect(await ranWithPreapproval([])).toBe(false);
  });
});
