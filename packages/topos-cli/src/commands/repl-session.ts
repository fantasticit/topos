/**
 * 持续会话的运行侧：**一个会话，多次运行**（design D1）。
 *
 * 与 `connect.ts` 的差别只有一处，而那一处就是本变更的全部内容：
 * 那边每接一次运行就现开进程、工作区、会话，跑完一并关掉；这边把进程层、工作区层、
 * 会话层**开一次并持有**，每一轮只开一个运行上下文，且在该轮收尾时立刻释放。
 *
 * 于是「第二轮看得见第一轮」不需要任何新能力：模型历史由会话日志投影而来，
 * 会话没换，日志就是接着长的。
 *
 * 两层例外由用户显式触发：`/new` 换会话（工作区不动），切工作区连带换会话
 * （会话挂在工作区之下）。除此之外，这两层的开启次数**不随轮数增长**——
 * 那正是 `ReplLedger` 记着的东西。
 */
import { mkdir } from 'node:fs/promises';

import { listWorkspaceIds } from '@topos/core';
import type {
  BoundaryGuard,
  ModelTransport,
  ProcessContext,
  SessionContext,
  WorkspaceContext,
} from '@topos/core';

import { createInProcessTransportPair } from '../transport/inproc.js';
import type { ReplLedger, ReplSession, ReplSessionOptions, TurnSpec } from '../repl/types.js';

import type { EnvTable } from './config.js';
import { loadSettings, resolveHome } from './settings.js';
import type { RunConnection } from './run.js';
import {
  createTurnRunBody,
  endpointTransport,
  openProcess,
  openSession,
  openWorkspace,
} from './runtime.js';
import { serveRun } from './serve.js';
import { SELECTION_DOC_KEY } from './ws.js';

export interface ReplSessionDeps extends ReplSessionOptions {
  /** 覆盖端点传输层。**测试注入的就是它**。 */
  readonly modelTransport?: ModelTransport | undefined;
  /** 边界判定器。**缺省没有**——于是缺省不产生任何权限审批（core 的 design D7）。 */
  readonly boundary?: BoundaryGuard | undefined;
  /** 用户主目录（引导文件的落点）。**测试注入的就是它**，生产取 `os.homedir()`。 */
  readonly homedir?: string;
}

interface Counters {
  runsOpened: number;
  runsReleased: number;
  sessionsOpened: number;
  workspacesOpened: number;
}

/** 工作区根必须先存在，理由与一次性模式相同（见 `runtime.ts` 的长注释）。 */
async function openWorkspaceAt(
  runtime: ProcessContext,
  userId: string,
  workspaceId: string,
  createIfMissing: boolean,
): Promise<WorkspaceContext> {
  const workspace = await openWorkspace(runtime, { userId, workspaceId, createIfMissing });
  await mkdir(workspace.scope.paths.files, { recursive: true });
  return workspace;
}

export async function openReplSession(deps: ReplSessionDeps): Promise<ReplSession> {
  const env: EnvTable = deps.env;
  const config = await loadSettings(env, { homedir: deps.homedir });
  const now = deps.now ?? Date.now;
  const transport =
    deps.modelTransport ??
    (config.endpoint === undefined
      ? undefined
      : endpointTransport(config.endpoint, config.fillUsage));
  const runtime = openProcess({
    home: resolveHome(env, { homedir: deps.homedir }),
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    env,
    ...(transport === undefined ? {} : { modelTransport: transport }),
  });
  const counters: Counters = {
    runsOpened: 0,
    runsReleased: 0,
    sessionsOpened: 0,
    workspacesOpened: 0,
  };

  let workspaceId = config.workspaceId;
  let workspace = await openWorkspaceAt(runtime, config.userId, workspaceId, true);
  counters.workspacesOpened += 1;
  let session: SessionContext = openSession(workspace, deps.sessionId ?? `session-${now()}`);
  counters.sessionsOpened += 1;
  let modelName = config.endpoint?.model ?? '';

  const renew = (): string => {
    // 先开新的再关旧的会绕开"同一时刻两个会话都活着"的疑问；这里顺序反过来也无妨，
    // 因为会话之间没有共享状态——**但旧的必须真的关掉**，否则 `/new` 只是换了个名字。
    session.dispose();
    session = openSession(workspace, `session-${now()}-${counters.sessionsOpened}`);
    counters.sessionsOpened += 1;
    return session.sessionId;
  };

  return {
    get sessionId(): string {
      return session.sessionId;
    },
    get workspaceId(): string {
      return workspaceId;
    },
    get modelName(): string {
      return modelName;
    },
    get ledger(): ReplLedger {
      return { ...counters };
    },

    beginTurn(spec: TurnSpec): Promise<RunConnection> {
      const pair = createInProcessTransportPair();
      const finished = serveRun({
        server: pair.server,
        runId: spec.runId,
        ...(deps.now === undefined ? {} : { now: deps.now }),
        body: createTurnRunBody({
          session,
          runId: spec.runId,
          modelName,
          prompt: spec.prompt,
          sandboxMode: config.sandboxMode,
          env,
          requiredEnforcement: config.requiredEnforcement,
          maxTurns: spec.maxTurns,
          ...(deps.now === undefined ? {} : { now: deps.now }),
          ...(deps.boundary === undefined ? {} : { boundary: deps.boundary }),
          observeRun: (phase, run) => {
            if (phase === 'opened') {
              counters.runsOpened += 1;
              return;
            }
            // **只认真的释放**：`disposed` 为假说明 `dispose()` 没被调到，
            // 这时候把它记成已释放，这份账就成了一句自我安慰。
            counters.runsReleased += run.disposed ? 1 : 0;
          },
        }),
      });
      return Promise.resolve({ client: pair.client, finished });
    },

    renew,
    useModel(next: string): void {
      modelName = next;
    },
    listWorkspaces(): Promise<readonly string[]> {
      return listWorkspaceIds(runtime, config.userId);
    },
    async useWorkspace(next: string): Promise<void> {
      // **必须先确认它存在**：允许切到一个不存在的 id，等于把一次拼写错误
      // 存成持久的默认值（与 `topos ws use` 同一条规矩）。
      const opened = await openWorkspaceAt(runtime, config.userId, next, false);
      await runtime.docs.write(SELECTION_DOC_KEY, JSON.stringify({ workspaceId: next }));
      session.dispose();
      workspace.dispose();
      workspace = opened;
      workspaceId = next;
      counters.workspacesOpened += 1;
      session = openSession(workspace, `session-${now()}-${counters.sessionsOpened}`);
      counters.sessionsOpened += 1;
    },
    dispose(): void {
      session.dispose();
      workspace.dispose();
      runtime.dispose();
    },
  };
}
