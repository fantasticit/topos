/**
 * 端到端夹具：**从组合根装起**，四层作用域一个不落。
 *
 * 与 `test/loop/support.ts` 的区别是刻意的：那一份直接给循环喂装好的零件，
 * 用来证明循环本身的性质；这一份走 `createProcessContext → openWorkspaceContext →
 * openSessionContext → beginRun → createAgent`，用来证明**那些零件真的被接上了**。
 * 两者都要有——只有前者，接线错了没人知道；只有后者，循环的分支覆盖不到。
 *
 * 三处替身，各有理由：沙箱接缝（真沙箱要起进程，且各平台行为不同）、
 * 子进程运行器（同上）、传输层（不联网）。**其余一律用真的**：真目录、真日志、
 * 真提示词装配、真边界解析——它们正是接线容易错的地方。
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
  type ProcessContext,
  type RunContext,
  type SessionContext,
  type WorkspaceContext,
} from '@/composition/index';
import type { ConfinedArgv, SandboxSeam } from '@/exec/index';
import type { PreviewProvider } from '@/preview';
import type { PromptDirectory } from '@/prompt/watch';
import type { AgentEvent } from '@/protocol/events';
import type { SessionEvent } from '@/session/types';
import type { ProcessRunner, ProcessRunResult } from '@/tools/ports';

import { createFakeTransport, type FakeTransport, type ScriptedAttempt } from '../../model/support';

/** 只报告事实的假沙箱：包装成一条"什么都没做"的 argv，完整性由调用方指定。 */
export function fakeSandbox(enforcement: 'full' | 'partial' = 'full'): SandboxSeam {
  return {
    confine(argv: readonly string[]): ConfinedArgv {
      return {
        backend: 'fake',
        argv: ['fake-confine', ...argv],
        enforcement,
        denialSignatures: ['Operation not permitted'],
        runnerFailureRules: [],
      };
    },
  };
}

export interface FakeRunner extends ProcessRunner {
  readonly calls: readonly { readonly argv: readonly string[]; readonly cwd: string }[];
}

export function fakeRunner(result: Partial<ProcessRunResult> = {}): FakeRunner {
  const calls: { argv: readonly string[]; cwd: string }[] = [];
  return {
    calls,
    async run(request): Promise<ProcessRunResult> {
      calls.push({ argv: request.argv, cwd: request.cwd });
      return {
        exitCode: 0,
        stdout: '',
        stderr: '',
        timedOut: false,
        outputTruncated: false,
        ...result,
      };
    },
  };
}

export interface AgentFixture {
  readonly home: string;
  readonly runtime: ProcessContext;
  readonly workspace: WorkspaceContext;
  readonly session: SessionContext;
  readonly run: RunContext;
  readonly transport: FakeTransport;
  readonly runner: FakeRunner;
  readonly searchRunner: FakeRunner;
  readonly events: AgentEvent[];
  /** 工作区根（`<wsid>/files`），也就是沙箱边界。 */
  readonly workspaceRoot: string;
  agent(config?: Partial<AgentConfig>): Agent;
  records(): Promise<readonly SessionEvent[]>;
  cleanup(): Promise<void>;
}

export interface AgentFixtureOptions {
  readonly attempts: readonly ScriptedAttempt[];
  readonly runId?: string;
  readonly sessionId?: string;
  readonly enforcement?: 'full' | 'partial';
  readonly sandbox?: SandboxSeam;
  /** 预览提供方。**缺省一个都不接**——那正是生产的缺省形态（降级可用）。 */
  readonly previewProviders?: readonly PreviewProvider[];
  /**
   * 追加的提示词目录。**缺省一个都不加**：core 自带的 `prompts/` 里没有人格节，
   * 那一节住在宿主（`topos-host/prompts/05-persona.md`）。要证明"专家正文换掉了
   * 人格节"，就得先有一台装了人格节的宿主，因此这个口子必须存在。
   */
  readonly promptDirs?: readonly PromptDirectory[];
}

export async function makeAgentFixture(options: AgentFixtureOptions): Promise<AgentFixture> {
  // mkdtemp 之后必须 realpath：macOS 的 tmpdir 本身是软链，不解析的话工作区根
  // 与工具解析出来的路径差一个前缀，边界判定测的就不是边界了。
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'topos-agent-')));
  const transport = createFakeTransport({ attempts: options.attempts });
  const runner = fakeRunner();
  const searchRunner = fakeRunner();
  const events: AgentEvent[] = [];

  const runtime = createProcessContext({
    home,
    sandbox: options.sandbox ?? fakeSandbox(options.enforcement ?? 'full'),
    runner,
    searchRunner,
    transport,
    ...(options.previewProviders === undefined
      ? {}
      : { previewProviders: options.previewProviders }),
  });
  const workspace = await openWorkspaceContext(runtime, {
    userId: 'u1',
    workspaceId: 'w1',
    ...(options.promptDirs === undefined ? {} : { promptDirs: options.promptDirs }),
  });
  const session = openSessionContext(workspace, { sessionId: options.sessionId ?? 's1' });
  const run = beginRun(session, { runId: options.runId ?? 'r1' });
  fs.mkdirSync(workspace.scope.root, { recursive: true });

  return {
    home,
    runtime,
    workspace,
    session,
    run,
    transport,
    runner,
    searchRunner,
    events,
    workspaceRoot: workspace.scope.root,

    agent(config: Partial<AgentConfig> = {}): Agent {
      return createAgent(run, {
        modelName: 'topos-test-model',
        deploymentMode: 'workspace-write',
        requiredEnforcement: 'full',
        events: (event) => events.push(event),
        // 退避基数归零 + 假睡眠：单测里绝不真的等，否则这条用例的成败取决于运气。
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
