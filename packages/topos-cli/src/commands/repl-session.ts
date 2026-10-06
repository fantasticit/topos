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

import { listWorkspaceIds, recoverPendingToolPresentations, settleCleanup } from '@topos/core';
import type {
  BoundaryGuard,
  ModelTransport,
  PluginTrustPrompt,
  ProcessContext,
  PromptDirectory,
  SessionContext,
  WorkspaceContext,
} from '@topos/core';
import type { PluginCommandSource } from '@topos/core/plugin-commands';
import type { PluginContributionRegistry } from '@topos/plugin-runtime';

import { createInProcessTransportPair } from '../transport/inproc.js';
import type { SlashCompositionRequest } from '../repl/commands.js';
import type { ReplLedger, ReplSession, ReplSessionOptions, TurnSpec } from '../repl/types.js';

import type { EnvTable } from './config.js';
import {
  assertModelSettings,
  loadSettings,
  resolveHome,
  type ResolvedSettings,
} from './settings.js';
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
import { captureCliPluginGeneration, type CliPluginGeneration } from './plugin-generation.js';
import { enabledCliPluginIds } from './plugin-enabled-policy.js';
import {
  closeCliPluginDataScopes,
  closeCliPluginSessionScope,
  closeCliPluginWorkspaceScope,
} from './plugin-data-scopes.js';

async function closeReplContext(
  session: SessionContext,
  workspace: WorkspaceContext,
): Promise<void> {
  await settleCleanup(
    [
      () => closeCliPluginSessionScope(session),
      () => closeCliPluginWorkspaceScope(workspace),
      () => session.dispose(),
      () => workspace.dispose(),
    ],
    { message: 'CLI 持续会话上下文收场失败。' },
  );
}

function scheduleSessionClose(pending: Promise<void>, session: SessionContext): Promise<void> {
  return settleAfter(
    pending,
    [() => closeCliPluginSessionScope(session), () => session.dispose()],
    'CLI 持续会话切换时收场失败。',
  );
}

async function settleAfter(
  pending: Promise<void>,
  cleanup: readonly (() => void | PromiseLike<void>)[],
  message: string,
): Promise<void> {
  try {
    await pending;
  } catch (primary) {
    await settleCleanup(cleanup, { message, primary });
    throw primary;
  }
  await settleCleanup(cleanup, { message });
}

function disposeReplRuntime(
  pending: Promise<void>,
  session: SessionContext,
  workspace: WorkspaceContext,
  runtime: ProcessContext,
): Promise<void> {
  return settleAfter(
    pending,
    [
      () => closeReplContext(session, workspace),
      () => closeCliPluginDataScopes(runtime),
      () => runtime.dispose(),
    ],
    'CLI 持续会话运行时收场失败。',
  );
}

async function countOpenedWorkspace<T>(open: () => Promise<T>, counters: Counters): Promise<T> {
  const workspace = await open();
  counters.workspacesOpened += 1;
  return workspace;
}

function countOpenedSession(open: () => SessionContext, counters: Counters): SessionContext {
  const session = open();
  counters.sessionsOpened += 1;
  return session;
}

function recoverOpenedSession(session: SessionContext, deps: ReplSessionDeps): void {
  void recoverPendingToolPresentations({ log: session.log }).catch((error: unknown) => {
    const detail = error instanceof Error ? error.message : String(error);
    const message = `会话展示信息恢复失败，已保留待恢复状态：${detail}`;
    if (deps.onPluginNotice !== undefined) {
      deps.onPluginNotice(message);
      return;
    }
    process.stderr.write(`${message}\n`);
  });
}

async function loadReplSettings(deps: ReplSessionDeps, env: EnvTable): Promise<ResolvedSettings> {
  const config = await loadSettings(env, { homedir: deps.homedir });
  assertModelSettings(config);
  return config;
}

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
  /** 统一插件运行时已激活的通用贡献表。 */
  readonly pluginContributions?: PluginContributionRegistry | undefined;
  /** CLI 进程入口已固定的统一 generation。 */
  readonly pluginGeneration?: CliPluginGeneration | undefined;
}

interface Counters {
  runsOpened: number;
  runsReleased: number;
  sessionsOpened: number;
  workspacesOpened: number;
}

function createCounters(): Counters {
  return { runsOpened: 0, runsReleased: 0, sessionsOpened: 0, workspacesOpened: 0 };
}

/**
 * 造一个"按 id 开工作区"的口子，**把这个会话不变的那三样闭进去**：进程、用户、
 * 以及这台机器上装着的插件贡献的提示词目录。
 *
 * 工作区根必须先存在，理由与一次性模式相同（见 `runtime.ts` 的长注释）。建的是
 * `scope.root`——**子进程的工作目录就是它**。`scope.paths.files` 只在没给自定义根时
 * 才是同一个目录，而工作空间的根登记在 `config.json` 里、随时可以在别处。
 *
 * 提示词目录必须闭进来而不是每处调用各自记得传：它挂在工作区上，而工作区在两处开
 * （开场一次、`/ws` 切换一次）。漏掉切换那一处的现象是**用户切一次工作区，插件的
 * 提示词就整批消失**——切换之后那是一个全新的 `PromptSource`，而没有任何一处报错。
 */
function workspaceOpenerOf(
  runtime: ProcessContext,
  userId: string,
  pluginPromptDirs: readonly PromptDirectory[],
  pluginPromptFlags: Readonly<Record<string, boolean>>,
  pluginContributions: PluginContributionRegistry | undefined,
  pluginGeneration: CliPluginGeneration,
): (workspaceId: string, createIfMissing: boolean) => Promise<WorkspaceContext> {
  return async (workspaceId: string, createIfMissing: boolean) => {
    const workspace = await openWorkspace(runtime, {
      userId,
      workspaceId,
      createIfMissing,
      pluginPromptDirs,
      pluginPromptFlags,
      ...(pluginContributions === undefined ? {} : { pluginContributions }),
      pluginGeneration,
    });
    await mkdir(workspace.scope.root, { recursive: true });
    return workspace;
  };
}

/**
 * `openReplSession` 真正交出来的类型：在 `ReplSession` 之上多带一份**这一轮插件
 * 贡献的斜杠命令与技能名单**（已经算成 `composeSlashCommands` 认得的形状）。
 *
 * **必须在这里加字段，不能改 `repl/types.ts` 的 `ReplSession`**（那份契约不归本文件
 * 所有，本次改动也不许碰）。多出来的这一个字段结构上仍然是 `ReplSession` 的超集，
 * 因此把它当 `ReplSessionOpener`（回填 `ReplHostDeps.openSession`）用，或者直接把
 * `session` 那部分递给 `runReplLoop`，两条路都不用另外转换。
 *
 * 装配点（把命令行真的接通插件命令的那一步）要的是这个类型：**先调一次本函数**
 * （唯一一次 `bootCliKernelPlugins`），把 `.pluginCommands` 转给
 * `RunCommandDeps.pluginCommands`，把 `session` 那部分包成一个"直接返回已开好的
 * 会话"的 `openSession` 传给 `repl` 那组依赖——这样才不会为了凑数据而二次装配插件。
 */
export interface ReplSessionWithPluginCommands extends ReplSession {
  readonly pluginCommands: SlashCompositionRequest;
}

/**
 * 把「一条一条」的命令贡献（`registrar.commands` 那份原始清单，记在贡献者名下）
 * 按插件分桶，变成 `composeSlashCommands` 认得的 `PluginCommandSource[]`。
 *
 * 分桶必须在这里做，不在 `runtime-plugins.ts`：那边转出的是"谁贡献了什么"这个
 * 原始事实（与 `experts` 同一种形状，一条一个贡献者），按插件分组是"喂给合表
 * 函数"这一个特定消费者才要的形状——混进转出面，`CliKernelPluginContributions`
 * 就会绑死在唯一一个消费者的输入格式上。
 */
function pluginCommandSourcesOf(
  contributions: CliKernelPluginContributions['commands'],
): readonly PluginCommandSource[] {
  const byPlugin = new Map<string, unknown[]>();
  for (const { pluginId, command } of contributions) {
    const bucket = byPlugin.get(pluginId);
    if (bucket === undefined) {
      byPlugin.set(pluginId, [command]);
    } else {
      bucket.push(command);
    }
  }
  return Object.freeze(
    [...byPlugin.entries()].map(([pluginId, commands]) => ({
      pluginId,
      commands: Object.freeze(commands),
    })),
  );
}

/**
 * 命令与技能一起算，一次性算，跟着开场那次工作区走。
 *
 * 技能名单必须来自"这一轮真的打开的那个工作区"（撞名裁决要它），因此不能在
 * `bootCliKernelPlugins` 那一步算——那时候工作区还没开出来。装不上插件时
 * `plugins.commands` 本就是空数组（`bootCliKernelPlugins` 的既有纪律），这里
 * 原样落回一场没有插件命令的对话，不是新的降级。
 *
 * **不随 `/ws` 切换重算**：命令表在 `runReplLoop` 里只在循环开场合一次
 * （`composeSlashCommands` 那一句），本函数交出去的这份快照与它同一条时序——
 * 若某天要做到"切工作区之后命令表跟着换"，那是循环层的另一次改动，不在这里补。
 */
async function pluginCommandsFor(
  plugins: CliKernelPluginContributions,
  workspace: WorkspaceContext,
  pluginGeneration: CliPluginGeneration,
): Promise<SlashCompositionRequest> {
  return {
    // 标准目录贡献排在动态模块贡献之前；撞名裁决与顺序无关，顺序只决定清单排列。
    sources: [
      ...pluginGeneration.promptCommands.appCommandSources,
      ...pluginCommandSourcesOf(plugins.commands),
    ],
    reservedNames: await pluginGeneration.promptCommands.workspaceCommandReservations(workspace),
  };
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
  readonly pluginGeneration: CliPluginGeneration;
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
  const pluginGeneration =
    deps.pluginGeneration ??
    captureCliPluginGeneration(
      deps.pluginContributions,
      enabledCliPluginIds(deps.pluginContributions, env),
    );
  return { runtime, plugins, pluginGeneration };
}

function replTransportOf(
  deps: ReplSessionDeps,
  config: ResolvedSettings,
): ModelTransport | undefined {
  return (
    deps.modelTransport ??
    (config.endpoint === undefined
      ? undefined
      : endpointTransport(config.endpoint, config.fillUsage))
  );
}

/**
 * 一次回合的执行体。
 *
 * 抽出来是因为 `openReplSession` 顶到了 `max-lines-per-function`，而这一坨里没有
 * 一行需要看得见那个闭包。
 *
 * **这次抽取保住的是既有语义，不是建立了新的。** 抽取前那一格写的是对象字面量的
 * shorthand（`{ session, modelName, … }`），求值就发生在 `beginTurn` 的同步体里，
 * 早已把两个 `let` 的当前值拷进了 `options`；现在只是把同一条表达式挪进本函数的
 * 实参对象，同一个同步 tick、同一个取值时刻。
 *
 * 之所以仍要写下来：`session` 与 `modelName` 会被 `/new` 与 `/model` 改写，而
 * `createTurnRunBody` 交出来的那个 body 是**之后**才被执行的。哪天有人把这两格
 * 改成 `() => session` 一类的惰性取法，一次回合就会用上另一个会话或另一个模型，
 * 而那种错在日志里和正常运行长得一模一样。守着它的是
 * `test/repl/session.test.ts` 里那两条——断的是端点真收到的 `model`
 * 与模型看不看得见上一轮的话，不是"某个函数被调过"。
 */
function turnRunBodyOf(input: {
  readonly deps: ReplSessionDeps;
  readonly env: EnvTable;
  // 两个都对着 `createTurnRunBody` 自己的契约取，不另引一份名字：引进来的那一份
  // 会独立于它漂，而漂开的现象是这里编得过、传下去的档位却不是它认的那个。
  readonly sandboxMode: Parameters<typeof createTurnRunBody>[0]['sandboxMode'];
  readonly requiredEnforcement: Parameters<typeof createTurnRunBody>[0]['requiredEnforcement'];
  readonly plugins: CliKernelPluginContributions;
  readonly counters: Counters;
  readonly session: SessionContext;
  readonly modelName: string;
  readonly contextWindowTokens: number | undefined;
  readonly chatModelDefaults: ResolvedSettings['chatModelDefaults'];
  readonly spec: TurnSpec;
  readonly pluginGeneration: CliPluginGeneration;
}): ReturnType<typeof createTurnRunBody> {
  const { deps, plugins, counters, spec } = input;
  return createTurnRunBody({
    session: input.session,
    runId: spec.runId,
    modelName: input.modelName,
    ...(input.contextWindowTokens === undefined
      ? {}
      : { contextWindowTokens: input.contextWindowTokens }),
    ...input.chatModelDefaults,
    prompt: spec.prompt,
    sandboxMode: input.sandboxMode,
    env: input.env,
    pluginTools: plugins.tools,
    pluginExperts: plugins.experts,
    /*
     * 提示词标志。目录那一半在 `openWorkspaceAt` 里给——两者同进同出，
     * 只给目录的话 `UNKNOWN_FLAG` 会把整份系统提示词打死。
     */
    pluginPromptFlags: plugins.promptFlags,
    ...(deps.pluginContributions === undefined
      ? {}
      : { pluginContributions: deps.pluginContributions }),
    pluginGeneration: input.pluginGeneration,
    requiredEnforcement: input.requiredEnforcement,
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
  });
}

function modelSnapshot(
  config: ResolvedSettings,
  modelName: string,
): {
  readonly name: string;
  readonly defaults: ResolvedSettings['chatModelDefaults'];
  readonly contextWindowTokens: number | undefined;
} {
  const configured = config.endpoint?.model ?? '';
  return modelName === configured
    ? {
        name: modelName,
        defaults: config.chatModelDefaults,
        contextWindowTokens: config.contextWindow,
      }
    : { name: modelName, defaults: {}, contextWindowTokens: undefined };
}

export async function openReplSession(
  deps: ReplSessionDeps,
): Promise<ReplSessionWithPluginCommands> {
  const env: EnvTable = deps.env;
  const config = await loadReplSettings(deps, env);
  const now = deps.now ?? Date.now;
  const transport = replTransportOf(deps, config);
  const { runtime, plugins, pluginGeneration } = await openReplRuntime(deps, env, transport);
  const counters = createCounters();
  let workspaceId = config.workspaceId;
  const openWorkspaceAt = workspaceOpenerOf(
    runtime,
    config.userId,
    plugins.promptDirectories,
    plugins.promptFlags,
    deps.pluginContributions,
    pluginGeneration,
  );
  let workspace = await countOpenedWorkspace(() => openWorkspaceAt(workspaceId, true), counters);
  const pluginCommands = await pluginCommandsFor(plugins, workspace, pluginGeneration);
  let session = countOpenedSession(
    () => openSession(workspace, deps.sessionId ?? `session-${now()}`),
    counters,
  );
  recoverOpenedSession(session, deps);
  let model = modelSnapshot(config, config.endpoint?.model ?? '');
  let pendingContextClose: Promise<void> = Promise.resolve();
  let disposing: Promise<void> | undefined;

  const renew = (): string => {
    // 先开新的再关旧的会绕开"同一时刻两个会话都活着"的疑问；这里顺序反过来也无妨，
    // 因为会话之间没有共享状态——**但旧的必须真的关掉**，否则 `/new` 只是换了个名字。
    const previous = session;
    pendingContextClose = scheduleSessionClose(pendingContextClose, previous);
    session = openSession(workspace, `session-${now()}-${counters.sessionsOpened}`);
    counters.sessionsOpened += 1;
    recoverOpenedSession(session, deps);
    return session.sessionId;
  };

  return {
    pluginCommands,
    get sessionId(): string {
      return session.sessionId;
    },
    get workspaceId(): string {
      return workspaceId;
    },
    get modelName(): string {
      return model.name;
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
        // `session` 与 `modelName` 在这一刻取值，不交给闭包捕获：理由见 `turnRunBodyOf`。
        body: turnRunBodyOf({
          deps,
          env,
          sandboxMode: config.sandboxMode,
          requiredEnforcement: config.requiredEnforcement,
          plugins,
          counters,
          session,
          modelName: model.name,
          contextWindowTokens: model.contextWindowTokens,
          chatModelDefaults: model.defaults,
          spec,
          pluginGeneration,
        }),
      });
      return Promise.resolve({ client: pair.client, finished });
    },

    renew,
    useModel(next: string): void {
      // `/model` 换的是远端模型名，不是另一份模型档案；不得携带原档案的预设。
      model = modelSnapshot(config, next);
    },
    listWorkspaces(): Promise<readonly string[]> {
      return listWorkspaceIds(runtime, config.userId);
    },
    async useWorkspace(next: string): Promise<void> {
      // **必须先确认它存在**：允许切到一个不存在的 id，等于把一次拼写错误
      // 存成持久的默认值（与 `topos ws use` 同一条规矩）。
      const opened = await openWorkspaceAt(next, false);
      await runtime.docs.write(SELECTION_DOC_KEY, JSON.stringify({ workspaceId: next }));
      await closeReplContext(session, workspace);
      workspace = opened;
      workspaceId = next;
      counters.workspacesOpened += 1;
      session = openSession(workspace, `session-${now()}-${counters.sessionsOpened}`);
      counters.sessionsOpened += 1;
      recoverOpenedSession(session, deps);
    },
    dispose(): Promise<void> {
      disposing ??= disposeReplRuntime(pendingContextClose, session, workspace, runtime);
      return disposing;
    },
  };
}
