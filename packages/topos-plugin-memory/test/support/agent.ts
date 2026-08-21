/*
 * **core 的端到端夹具的一份瘦身副本**（源头：`packages/topos-core/test/integration/support/agent-fixture.ts`）。
 *
 * 为什么是副本而不是引过去：源头用 `@/` 指 core 的 `src`，而本包的 `@/` 指本包的
 * `src`——**一个别名不可能同时指两个包**。vitest 的解析能凑合（按别名换路径），
 * `tsc` 不能：类型检查里 `@/composition/index` 会解析到本包，当场一堆"没有这个导出"。
 * 与 `support/composition.ts` 同一条理由，那边写在前面。
 *
 * **瘦在哪里**：源头还带着假子进程运行器、假传输层、预览提供方与 `AgentEvent` 收集，
 * 本包的记忆用例一个都用不上（它们各自现造一个记录型端点当 `config.transport`，
 * 而 `config.transport` 优先于进程级那份）。照搬过来只会多三份没人断言的替身。
 *
 * **代价如实说**：组合根的装配形状变了，这份副本会与源头漂移，而没有任何东西会报错
 * ——它甚至可能继续绿着，只是测的不再是生产里那条链。正确的收口是把这类夹具下沉成
 * 一个可发布的测试工具包；在那之前，改 core 的组合根或它的端到端夹具时要顺手看一眼这里。
 */
import fs from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  beginRun,
  createAgent,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  type Agent,
  type AgentConfig,
  type ConfinedArgv,
  type ModelVisibleEvent,
  type ProcessContext,
  type RunContext,
  type SandboxSeam,
  type SessionContext,
  type SessionEvent,
  type WorkspaceContext,
} from '@topos/core';

/**
 * 只报告事实的假沙箱：包装成一条"什么都没做"的 argv。
 *
 * 留着它而不是用缺省的平台自动探测：后者会去真机上找 `sandbox-exec` / `bwrap`，
 * 于是同一条用例在两台机器上装出的东西不一样——而本文件的用例一次沙箱都不会调。
 */
function fakeSandbox(): SandboxSeam {
  return {
    confine(argv: readonly string[]): ConfinedArgv {
      return {
        backend: 'fake',
        argv: ['fake-confine', ...argv],
        enforcement: 'full',
        denialSignatures: ['Operation not permitted'],
        runnerFailureRules: [],
      };
    },
  };
}

export interface AgentFixture {
  readonly runtime: ProcessContext;
  readonly workspace: WorkspaceContext;
  readonly session: SessionContext;
  readonly run: RunContext;
  agent(config: AgentConfig): Agent;
  records(): Promise<readonly SessionEvent[]>;
  cleanup(): Promise<void>;
}

/**
 * 从组合根装起，四层作用域一个不落：
 * `createProcessContext → openWorkspaceContext → openSessionContext → beginRun → createAgent`。
 *
 * 真目录、真日志、真存储——记忆的落点（`<ws>/memory`、`<home>/users/<uid>/memory`）
 * 与作用域的关系正是这条链决定的，换成替身就等于把被测的性质抹掉。
 */
export async function makeAgentFixture(): Promise<AgentFixture> {
  // mkdtemp 之后必须 realpath：macOS 的 tmpdir 本身是软链，不解析的话工作区根
  // 与工具解析出来的路径差一个前缀，边界判定测的就不是边界了。
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'topos-memory-')));

  const runtime = createProcessContext({ home, sandbox: fakeSandbox() });
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
  const session = openSessionContext(workspace, { sessionId: 's1' });
  const run = beginRun(session, { runId: 'r1' });
  fs.mkdirSync(workspace.scope.root, { recursive: true });

  return {
    runtime,
    workspace,
    session,
    run,

    agent(config: AgentConfig): Agent {
      return createAgent(run, config);
    },

    async records(): Promise<readonly SessionEvent[]> {
      return (await session.log.records()).map((record) => record.value);
    },

    async cleanup(): Promise<void> {
      run.dispose();
      workspace.dispose();
      runtime.dispose();
      await rm(home, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    },
  };
}

/** 起始输入：一条用户消息。抄自 core 的 `test/loop/support.ts`，同样会漂移。 */
export function userInput(text: string): readonly ModelVisibleEvent[] {
  return [{ type: 'user.message', text }];
}
