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
  PluginTrustPrompt,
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
  bootCliKernelPlugins,
  createTurnRunBody,
  endpointTransport,
  openProcess,
  openSession,
  openWorkspace,
  type CliKernelPluginContributions,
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
  /**
   * 内核级插件的确认通道。**测试注入的就是它**；生产在标准输入是终端时接一条
   * 真的终端问答，不是终端就一条都不给（拒绝是默认）。
   *
   * 与一次性模式同一条时序：**问在界面挂起之前**——`replMode` 先 `openSession`
   * 再 `mountReplUi`，而这一遭就在 `openSession` 里。
   */
  readonly pluginTrust?: PluginTrustPrompt | undefined;
  /** 插件加载留痕的去处。缺省写标准错误；**测试注入的就是它**。 */
  readonly onPluginNotice?: ((line: string) => void) | undefined;
}

interface Counters {
  runsOpened: number;
  runsReleased: number;
  sessionsOpened: number;
  workspacesOpened: number;
}

/**
 * 工作区根必须先存在，理由与一次性模式相同（见 `runtime.ts` 的长注释）。
 *
 * 建的是 `scope.root`——**子进程的工作目录就是它**。`scope.paths.files` 只在没给
 * 自定义根时才是同一个目录，而工作空间的根登记在 `config.json` 里、随时可以在别处。
 */
async function openWorkspaceAt(
  runtime: ProcessContext,
  userId: string,
  workspaceId: string,
  createIfMissing: boolean,
): Promise<WorkspaceContext> {
  const workspace = await openWorkspace(runtime, { userId, workspaceId, createIfMissing });
  await mkdir(workspace.scope.root, { recursive: true });
  return workspace;
}

/**
 * 进程层 + 这台机器上装着的内核插件贡献的工具与专家。**一起给**。
 *
 * 合成一个函数不是为了少写一行：插件**按进程装一次**（`import()` 的模块表按 URL
 * 缓存，而 `activate` 里那些注册大多重名即抛——装第二次的现象是所有插件集体
 * 加载失败，而它们其实都好好的），而持续会话的进程层也只在这里开一次。
 * 分两处的话，"开了进程却没装插件"是一次**不响的失败**：模型的工具表里少几条，
 * 它不报错，只会如实回答"我做不到"。
 *
 * 时序上它也必须在这里：**问在界面挂起之前**——`replMode` 先 `openSession`
 * 再 `mountReplUi`，一条终端问答与 ink 抢同一个屏幕是最费劲的那类现象。
 */
async function openReplRuntime(
  deps: ReplSessionDeps,
  env: EnvTable,
  transport: ModelTransport | undefined,
): Promise<{
  readonly runtime: ProcessContext;
  /** 工具与专家两样一起交出来：只接一半的现象是**不响**（插件页上有它，模型手上没有）。 */
  readonly plugins: CliKernelPluginContributions;
}> {
  const runtime = openProcess({
    home: resolveHome(env, { homedir: deps.homedir }),
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    env,
    ...(transport === undefined ? {} : { modelTransport: transport }),
  });
  const plugins = await bootCliKernelPlugins(runtime, {
    ...(deps.pluginTrust === undefined ? {} : { confirm: deps.pluginTrust }),
    ...(deps.onPluginNotice === undefined ? {} : { onNotice: deps.onPluginNotice }),
  });
  return { runtime, plugins };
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
  const { runtime, plugins } = await openReplRuntime(deps, env, transport);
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
          pluginTools: plugins.tools,
          pluginExperts: plugins.experts,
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
