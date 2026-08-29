/*
 * **core 的端到端夹具的一份瘦身副本**（源头：`packages/topos-core/test/integration/support/agent-fixture.ts`）。
 *
 * 为什么是副本而不是引过去：源头用 `@/` 指 core 的 `src`，而本包的 `@/` 指本包的
 * `src`——**一个别名不可能同时指两个包**。vitest 的解析能凑合（按别名换路径），
 * `tsc` 不能：类型检查里 `@/composition/index` 会解析到本包，当场一堆"没有这个导出"。
 * 与 `support/loop.ts` / `support/model.ts` 同一条理由，那两份写在前面。
 *
 * **瘦在哪里**：源头还带着假子进程运行器、预览提供方与 `AgentEvent` 收集，本包这几条
 * 真装配用例一个都用不上（一次 Bash 都不跑，判据全落在会话日志与模型请求上）。
 * 假传输层直接复用本目录已有的那份副本（`support/model.ts`），不再抄第二遍。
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
  type ProcessContext,
  type RunContext,
  type SandboxSeam,
  type SessionContext,
  type SessionEvent,
  type WorkspaceContext,
} from '@topos/core';

import { createFakeTransport, type FakeTransport, type ScriptedAttempt } from './model';

const WINDOWS_TEST_SHELL = [
  'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  '-NoLogo',
  '-NoProfile',
  '-NonInteractive',
  '-Command',
] as const;

/**
 * 只报告事实的假沙箱：包装成一条"什么都没做"的 argv。
 *
 * 留着它而不是用缺省的平台自动探测：后者会去真机上找 `sandbox-exec` / `bwrap`，
 * 于是同一条用例在两台机器上装出的东西不一样——而这些用例一次沙箱都不会调。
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
  /** 进程级的假端点。用例给 `config.transport` 时它就不参与——后者优先。 */
  readonly transport: FakeTransport;
  agent(config?: Partial<AgentConfig>): Agent;
  records(): Promise<readonly SessionEvent[]>;
  cleanup(): Promise<void>;
}

/**
 * 从组合根装起，四层作用域一个不落：
 * `createProcessContext → openWorkspaceContext → openSessionContext → beginRun → createAgent`。
 *
 * 真目录、真日志、真存储、真拦截器展开——本包那三条拦截器是不是**真的被装上了**，
 * 只有走完这条链才答得出来，`attach*` 的返回值答不出来。
 */
export async function makeAgentFixture(
  attempts: readonly ScriptedAttempt[] = [],
): Promise<AgentFixture> {
  // mkdtemp 之后必须 realpath：macOS 的 tmpdir 本身是软链，不解析的话工作区根
  // 与工具解析出来的路径差一个前缀，边界判定测的就不是边界了。
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'topos-context-')));
  const transport = createFakeTransport({ attempts });

  const runtime = createProcessContext({ home, sandbox: fakeSandbox(), transport });
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
  const session = openSessionContext(workspace, { sessionId: 's1' });
  const run = beginRun(session, { runId: 'r1' });
  fs.mkdirSync(workspace.scope.root, { recursive: true });

  return {
    runtime,
    workspace,
    session,
    run,
    transport,

    agent(config: Partial<AgentConfig> = {}): Agent {
      return createAgent(run, {
        modelName: 'topos-test-model',
        deploymentMode: 'workspace-write',
        requiredEnforcement: 'full',
        ...(process.platform === 'win32' ? { shell: WINDOWS_TEST_SHELL } : {}),
        // 退避基数归零 + 假睡眠：单测里绝不真的等，否则用例的成败取决于运气。
        retry: { baseDelayMs: 0, sleep: async () => {} },
        ...config,
      });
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
