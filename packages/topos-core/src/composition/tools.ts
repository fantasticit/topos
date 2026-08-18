/**
 * 组合根 · 工具面（运行层）。
 *
 * 工具面挂在**运行**这一层，不在会话层，判据仍是那一条——「换一次 X 需不需要换它」：
 *
 *  - 「先读后写」登记册的生存期就是一次运行（`ToolContext.ledger` 的契约）。挂到
 *    会话上，昨天读过的文件今天还算读过，而文件早就被别人改了；
 *  - 沙箱策略里的模式来自**本次**批准（design D4：一次批准后的提权重试是一次策略更宽
 *    的新调用），会话级的策略表达不出这件事；
 *  - 提问工具带着本次运行的中止信号——挂在会话上，一次运行被取消不会解开另一次
 *    运行正卡着的提问。
 *
 * 反过来，**端口本身全在进程层**（工作区文件、两个子进程运行器），只有实例化出来的
 * 上下文在运行层。这与 `StorageProvider`（进程）之于 `EventStore`（工作区）同构。
 */
import type {
  SandboxEnforcement,
  SandboxExecutionPolicy,
  SandboxMode,
  SandboxModeSource,
} from '../exec/index.js';
import { resolveSandboxPolicy } from '../exec/index.js';
import { createAskTools, type InputResponder } from '../security/index.js';
import { applyWorkOperation, createWorkStore, type WorkId, type WorkStore } from '../work/index.js';
import type { WorkflowSource } from '../workflow/index.js';
import { openBlackboard, type Blackboard, type TeamActor, type TeamConfig } from '../team/index.js';
import {
  createArtifactPublishTool,
  createArtifactReadTool,
  createArtifactSearchTool,
  createBlobReadTool,
  createDefaultTools,
  createImageDescribeTool,
  createReadLedger,
  createSessionRecordedLocators,
  createMemoryTools,
  createTeamTools,
  createWorkTools,
  createWorkflowTools,
  createWorkspaceSearchEngine,
  type SearchCommands,
  type SearchEngine,
  type ShellDialect,
  type Tool,
  type VisionSeam,
  type ToolContext,
} from '../tools/index.js';

import type { AgentEventSink } from '../loop/index.js';

import { announcedArtifacts } from './artifacts.js';
import { createMemoryStoreFor, type MemoryConfig } from './memory.js';

/** 团队装配所需的三样东西：谁在说话、团章是什么、黑板落在哪。 */
export interface TeamSuiteConfig {
  readonly actor: TeamActor;
  readonly config: TeamConfig;
  /**
   * 黑板。不给即按标准落点自建（`<ws>/work` 那条流之外的自己一条）。
   * 可覆盖是为了让宿主把黑板接到自家的协作系统上。
   */
  readonly blackboard?: Blackboard | undefined;
}
import { assertActive } from './lifecycle.js';
import { publishingWorkStore } from './work-publish.js';
import type { ProcessContext } from './process.js';
import type { RunContext } from './run.js';

export interface ToolSuiteConfig {
  /**
   * 部署默认的沙箱模式。**必填**：缺省本身就是一个安全决定，
   * 库替部署方选一个等于把安全等级藏进依赖里（`resolveSandboxPolicy` 同规矩）。
   */
  readonly deploymentMode: SandboxMode;
  /**
   * 本部署要求的执行完整性。**必填、无缺省**：缺省成 `partial` 等于替部署方
   * 选了「接受降级」，缺省成 `full` 会让 Windows 上任何命令都跑不了。
   */
  readonly requiredEnforcement: SandboxEnforcement;
  /** 会话日志里记录过的模式。 */
  readonly sessionMode?: SandboxMode | undefined;
  /** 用户**本次显式批准**的模式，优先级最高。 */
  readonly approvedMode?: SandboxMode | undefined;
  /** 模式之外逐条列名的额外可写根（如受限子代理的状态目录）。 */
  readonly extraWritableRoots?: readonly string[] | undefined;
  /**
   * `Bash` 子进程的**完整**环境变量表，缺省空表。
   *
   * **不隐式继承宿主进程**：合并等于把宿主的一切（含凭证）默认交给受限进程，
   * 而这条泄漏路径不会有任何测试变红（`topos-sandbox` D10）。
   */
  readonly env?: Readonly<Record<string, string>> | undefined;
  /** shell 的 argv 前缀，缺省 `['/bin/bash', '-c']`。含登录标志时构造期即拒绝。 */
  readonly shell?: readonly string[] | undefined;
  readonly timeoutMs?: number | undefined;
  readonly searchCommands?: SearchCommands | undefined;
  /**
   * 本主机的平台标识，缺省 `process.platform`。
   *
   * **做成参数是为了可测**：查找实现的选择是按平台分的岔，而单测跑在 macOS 上。
   * 只读真实 `process.platform` 的话，「Windows 上不许 spawn `/usr/bin/find`」
   * 这条判据在 CI 与开发机上永远走不到，等于没有（`topos-windows-runnable` D-W3）。
   */
  readonly platform?: string | undefined;
  /**
   * `false` 表示**不装 `Bash`**（`topos-windows-runnable` D-W5）。缺省装。
   *
   * 部署方在本机沙箱不可用时用它降级：装上等于给模型一条必然以 `never-ran`
   * （终止整轮）收场的路，而它手上其实还有读写与查找。**由部署方显式关**——
   * 库不替它探测，探测结果怎么解读是宿主的事（还要配一句说得出下一步的话）。
   */
  readonly bashTool?: boolean | undefined;
  /**
   * 命令工具讲哪种方言。缺省按 `platform` 取（win32 → PowerShell）。
   *
   * **跟着解析出来的壳走，不跟着平台走**（`topos-windows-runnable` D-W1）：
   * 有人在 Windows 上把 `TOPOS_SHELL` 指到 `bash.exe`，工具就该叫回 `Bash`。
   * 宿主拿 `resolveAgentShell().dialect` 填这一项。
   */
  readonly shellDialect?: ShellDialect | undefined;
  /**
   * 单条工具结果进上下文的字符上限，缺省 `DEFAULT_TOOL_OUTPUT_LIMIT`。
   *
   * 它配的是**溢出策略**而不是某个工具：截断挂在 `tools.post-execute` 上，
   * 工具一律返回全文（`context/spill-policy.ts`）。
   */
  readonly outputLimit?: number | undefined;
  /**
   * `false` 表示不装溢出策略——工具输出原样进上下文。
   *
   * 正当理由只有一个：宿主自己接管了截断（例如换成远程存储的实现）。
   * 关掉它而不接管，一次 `yes` 就能把上下文撑爆。
   */
  readonly spill?: boolean | undefined;
  /**
   * 工作项面。**不给即整块不装**——工作项会改变模型的行为方式（它会开始拆解、
   * 标记、汇报），那是部署方要显式选择的东西。
   *
   * `store` 可覆盖：宿主自己接管工作项存储（换成远程服务、或与自家任务系统对接）时用它。
   */
  readonly work?:
    | {
        readonly store?: WorkStore | undefined;
        /**
         * 运行时实例标识。**给了才做孤儿作业回收**——没有它就分不清「别的实例正握着
         * 这条作业」和「上一个实例死了没来得及收场」，而猜错的代价是杀掉正在干的活。
         * 不给即不回收：留着一批孤儿比杀错一个便宜得多。
         */
        readonly lifecycleId?: string | undefined;
      }
    | undefined;
  /**
   * 团队身份。**给了就逐次校验编排权**，并装上黑板两件套。
   *
   * 不给即单人会话：一次编排权判定都不做，也没有黑板——那不是"降级"，
   * 是绝大多数会话的正常形态。
   *
   * **身份由装配点注入，绝不由模型自称。** 模型的工具入参里没有身份字段，
   * 因此提示词层面的花言巧语改不了判定（`team/authority.ts` 有用例钉着）。
   */
  readonly team?: TeamSuiteConfig | undefined;
  /**
   * 流程。**不给即整块不装**，且**没有工作项时也不装**——`workflow_start` 干的事
   * 就是把模板落成一棵工作项子树，没有工作项存储时装上它，模型每次调用都会
   * 撞在一个没有落点的写入上。
   *
   * `newId` 可覆盖：缺省按「运行标识 + 序号」生成，确定性、不引随机源。
   * 宿主自己有一套工作项编号规则时用它接过去。
   */
  readonly workflow?:
    | {
        readonly source: WorkflowSource;
        readonly newId?: (() => WorkId) | undefined;
      }
    | undefined;
  /**
   * 分级记忆。**不给即整块不装**，理由与工作项同：记忆会让模型带着上次会话的结论
   * 进来，那是部署方要显式选择的东西。
   */
  readonly memory?: MemoryConfig | undefined;
  /** 提问应答通道。**不给即不注册 `ask_user`**（design D5 / D7）。 */
  readonly ask?: InputResponder | undefined;
  readonly askTimeoutMs?: number | undefined;
  /**
   * 整体替换内置工具表。给了就完全不装内置工具——这是「宿主要全权限」时的正路
   * （design D5：部署方确实要全权限时由宿主注册自己的工具）。
   */
  readonly tools?: readonly Tool[] | undefined;
  /** 追加在工具表之后的宿主工具。与 `tools` 正交，两者都给即「自己的表 + 追加」。 */
  readonly extraTools?: readonly Tool[] | undefined;
  /**
   * 是否装上产物三件套（发布 / 检索 / 取回），缺省 `true`。
   *
   * 与 `ask_user` 的取舍不同：提问工具没有应答通道就**必须**不装（否则模型会卡在
   * 一次永远等不到回答的调用上），而资料库总是在的——工作区层已经装配好了它。
   * 关掉它的正当理由只有一个：宿主自己接管了交付面。
   */
  readonly artifactTools?: boolean | undefined;
  /**
   * 视觉接缝：让模型能把一张图交给"能看图的那个东西"。
   *
   * **不给即不装那个工具**——装上等于给模型一条"问了必然失败"的路，而它会反复重试
   * 直到把步数耗光。谁来当这个接缝由组合根决定（桌面宿主用用户自己配的视觉模型档案）。
   */
  readonly vision?: VisionSeam | undefined;
  /** 本次运行归属的工作项，落进产物溯源。 */
  readonly workItemId?: string | undefined;
  /**
   * 宿主可见事件的出口。**模型客户端、循环与产物发布共用它**，顺序即宿主看到的顺序。
   *
   * 它在工具面这一层就要存在，而不是只挂在 `AgentConfig` 上：显式发布是模型的一次
   * 工具调用，产物事件因此必须从工具面这条路发得出去。只在 agent 层接的话，
   * 单独装配工具面的宿主会得到一条"发布了但没人知道"的路径。
   */
  readonly events?: AgentEventSink | undefined;
}

export interface ToolSuite {
  readonly tools: readonly Tool[];
  /**
   * 这次装配用的工作项存储，**已经包过发布层**。
   *
   * 转出来是因为子代理面也要写工作项（账本），而它必须用**同一个实例**：
   * 各造一个的话，两份 `previous` 基线互不知情，一方写完另一方下次 diff
   * 会把早就存在的项报成一次刚发生的 `added`。不给 `work` 时是 `undefined`。
   */
  readonly workStore?: WorkStore | undefined;
  /** 一次运行一份：登记册与策略都在里面。 */
  readonly context: ToolContext;
  readonly policy: SandboxExecutionPolicy;
  /** 模式是谁定的（批准 / 会话 / 部署默认）。只进遥测，不参与判定。 */
  readonly modeSource: SandboxModeSource;
}

/**
 * Windows 上没有 `/usr/bin/find`，缺省命令那条路是死的，改走 `WorkspaceFs`
 * （`topos-windows-runnable` D-W3）。**这里是唯一把它具体化的地方**——别处
 * `new` 一份，`searchCommands` 这个配置项就成了摆设。
 *
 * 显式命令优先由 `createSearchTool` 保证，这里只管「该不该备一份引擎」。
 */
function searchEngineFor(runtime: ProcessContext, platform: string): SearchEngine | undefined {
  return platform === 'win32' ? createWorkspaceSearchEngine(runtime.workspaceFs) : undefined;
}

/** 方言缺省跟平台走；宿主给了就以宿主的为准（它知道壳解析成了什么）。 */
function dialectFor(config: ToolSuiteConfig, platform: string): ShellDialect {
  return config.shellDialect ?? (platform === 'win32' ? 'powershell' : 'bash');
}

function builtinTools(run: RunContext, config: ToolSuiteConfig): readonly Tool[] {
  const workspace = run.session.workspace;
  const runtime = workspace.process;
  const platform = config.platform ?? process.platform;
  const engine = searchEngineFor(runtime, platform);
  return createDefaultTools({
    sandbox: runtime.sandbox,
    runner: runtime.runner,
    searchRunner: runtime.searchRunner,
    ...(engine === undefined ? {} : { searchEngine: engine }),
    ...(config.bashTool === undefined ? {} : { bashTool: config.bashTool }),
    shellDialect: dialectFor(config, platform),
    skills: workspace.skills,
    requiredEnforcement: config.requiredEnforcement,
    ...(config.env === undefined ? {} : { env: config.env }),
    ...(config.shell === undefined ? {} : { shell: config.shell }),
    ...(config.timeoutMs === undefined ? {} : { timeoutMs: config.timeoutMs }),
    ...(config.searchCommands === undefined ? {} : { searchCommands: config.searchCommands }),
  });
}

/**
 * 产物三件套。溯源在**装配点**填好：工具不认识会话与运行，也不该认识——
 * 让它自己去某处取当前会话，等于给它一条绕过上下文的路。
 */
function artifactTools(run: RunContext, config: ToolSuiteConfig): readonly Tool[] {
  if (config.artifactTools === false) {
    return [];
  }
  // 经宣告装饰器拿资料库：显式发布同样要上线，与自动收录走的是同一个发出点。
  const library = announcedArtifacts(run, config.events);
  const origin = { sessionId: run.session.sessionId, runId: run.runId };
  return [
    createArtifactPublishTool({
      library,
      origin,
      ...(config.workItemId === undefined ? {} : { workItemId: config.workItemId }),
    }),
    createArtifactSearchTool({ library }),
    createArtifactReadTool({ library }),
  ];
}

/** 视觉工具：**给了接缝才装**，理由见 `ToolSuiteConfig.vision`。 */
function visionTools(config: ToolSuiteConfig): readonly Tool[] {
  return config.vision === undefined ? [] : [createImageDescribeTool({ vision: config.vision })];
}

/**
 * 工作项存储：两条流都落在 `<ws>/work/` 下。
 *
 * 会话作用域的项走 `session-<sid>` 这条流，**不进会话日志**——`SessionEvent` 是封闭
 * 联合，`SessionLog.records()` 的返回类型据此写死，往那条流里塞工作项记录会让那句
 * 类型变成谎话，且没有任何东西会报错。两条流的落点因此都在工作项自己的目录下。
 */
export function createWorkStoreFor(run: RunContext): WorkStore {
  const workspace = run.session.workspace;
  const store = workspace.process.storage.createEventStore(workspace.scope.paths.work);
  return createWorkStore({
    session: {
      sessionId: run.session.sessionId,
      streamId: `session-${run.session.sessionId}`,
      store,
    },
    workspaceStore: store,
    applyOperation: applyWorkOperation,
  });
}

/**
 * 工作项三件套。同样在组合根装配：它们要一份**会话级**的工作项存储。
 *
 * **不给 `work` 配置即整块不装。** 工作项会改变模型的行为方式（它会开始拆解、
 * 标记、汇报），那是部署方要显式选择的东西，不是一个可以替它默认打开的开关。
 */
function workTools(config: ToolSuiteConfig, store: WorkStore | undefined): readonly Tool[] {
  if (config.work === undefined || store === undefined) {
    return [];
  }
  return createWorkTools({
    store,
    // 团队身份**在这里**汇入。这一行是整条编排权规则唯一的生效点：
    // 不传它，`work-tools.ts` 的闸门永远拿到 `undefined`，`team/authority.ts`
    // 那一整套判定与它的用例就都成了摆设——而这件事没有任何现象。
    ...(config.team === undefined
      ? {}
      : { team: { actor: config.team.actor, config: config.team.config } }),
  });
}

/**
 * 流程两件套。
 *
 * **与工作项共用同一份存储**：`workflow_start` 落下去的子树，模型紧接着要用
 * `work_update` 去推进。两份存储读同一条事件流，今天还看不出差别，
 * 而那正是这种缺陷最贵的时候——等到 `WorkStore` 有了内存态才显形。
 *
 * `newId` 缺省按「运行标识 + 序号」生成：同一次运行内唯一（序号），跨运行也唯一
 * （运行标识唯一），且**不引随机源**——组合根不该为了造一个标识去依赖 `node:crypto`。
 */
function workflowTools(
  run: RunContext,
  config: ToolSuiteConfig,
  store: WorkStore | undefined,
): readonly Tool[] {
  if (config.workflow === undefined || store === undefined) {
    return [];
  }
  let seq = 0;
  const fallback = (): WorkId => {
    seq += 1;
    return `${run.runId}-wf-${String(seq)}` as WorkId;
  };
  return createWorkflowTools({
    source: config.workflow.source,
    work: store,
    newId: config.workflow.newId ?? fallback,
  });
}

/**
 * 黑板两件套。**跟着团队配置走**：没有团队就没有黑板——它是成员之间唯一的
 * 间接通道，单人会话里读写一块只有自己的黑板没有任何意义。
 */
function teamTools(run: RunContext, config: ToolSuiteConfig): readonly Tool[] {
  if (config.team === undefined) {
    return [];
  }
  const workspace = run.session.workspace;
  return createTeamTools({
    blackboard:
      config.team.blackboard ??
      openBlackboard({
        team: config.team.actor.team,
        store: workspace.process.storage.createEventStore(workspace.scope.paths.work),
      }),
    actor: config.team.actor,
  });
}

/**
 * 记忆两件套。同样是显式开关，且**与每步注入共用同一份存储**（见 `memory.ts` 的缓存）。
 *
 * 只装工具面不开注入是合法配置（`inject: false`）：那时模型写得进、查得到，
 * 但不会有东西被主动塞进上下文——适合"记忆由用户维护、模型按需查"的部署。
 */
function memoryTools(run: RunContext, config: ToolSuiteConfig): readonly Tool[] {
  if (config.memory === undefined) {
    return [];
  }
  return createMemoryTools({ store: config.memory.store ?? createMemoryStoreFor(run) });
}

/**
 * 溢出内容的回读工具。装配点在这里而不是 `createDefaultTools` 里，理由与产物三件套相同：
 * 它要一份**会话级**的白名单，而会话层要到组合根才有。
 *
 * **关掉溢出就不装它**：没有溢出就不会有定位符被记进日志，白名单恒空，
 * 那时装上它等于给模型一个每次调用都被拒绝的选项。
 */
function contextTools(run: RunContext, config: ToolSuiteConfig): readonly Tool[] {
  if (config.spill === false) {
    return [];
  }
  return [createBlobReadTool({ locators: createSessionRecordedLocators(run.session.log) })];
}

/**
 * 装配一次运行的工具面。
 *
 * 工作区根取 `workspace.scope.root`——**全局只此一份事实**（design §2）。
 * 这里不接受调用方另给一个根：两份配置必然漂移，漂移的那一刻边界就失效。
 */
export function createToolSuite(run: RunContext, config: ToolSuiteConfig): ToolSuite {
  assertActive(run, `装配运行 ${run.runId} 的工具面`);
  const session = run.session;
  const runtime = session.workspace.process;

  const { policy, modeSource } = resolveSandboxPolicy({
    workspaceRoot: session.workspace.scope.root,
    resolver: runtime.pathResolver,
    deploymentMode: config.deploymentMode,
    sessionId: session.sessionId,
    ...(config.sessionMode === undefined ? {} : { sessionMode: config.sessionMode }),
    ...(config.approvedMode === undefined ? {} : { approvedMode: config.approvedMode }),
    ...(config.extraWritableRoots === undefined
      ? {}
      : { extraWritableRoots: config.extraWritableRoots }),
  });

  const context: ToolContext = {
    policy,
    resolver: runtime.pathResolver,
    fs: runtime.workspaceFs,
    blobs: runtime.blobs,
    // 一次运行一份登记册：它是「先读后写」的记忆，跨运行复用等于把过期的认知
    // 当成读过（design D5 的第二条配套细节）。
    ledger: createReadLedger(),
  };

  const ask = createAskTools({
    ...(config.ask === undefined ? {} : { ask: config.ask }),
    ...(config.askTimeoutMs === undefined ? {} : { timeoutMs: config.askTimeoutMs }),
    signal: run.signal,
  });

  /*
   * 工作项存储算一次，工作项与流程共用。两处各建一份的话，将来 `WorkStore`
   * 一旦有了内存态，模型就会遇到"流程刚落下的子树，`work_query` 查不到"。
   *
   * **外面再包一层发布器**：写工作项的入口不止一个（四个 `work_*` 工具、流程
   * 实例化、子代理账本、作业收尾），而 `apply` 是它们唯一的出口。包在这里，
   * 每一条写入都会发出 `work.delta`——此前那条事件全仓零生产者，界面上的
   * 「任务列表」点开永远是空的。
   */
  const rawWorkStore =
    config.work === undefined ? undefined : (config.work.store ?? createWorkStoreFor(run));
  const workStore =
    rawWorkStore === undefined || config.events === undefined
      ? rawWorkStore
      : publishingWorkStore({ store: rawWorkStore, emit: config.events });

  return Object.freeze({
    tools: Object.freeze([
      ...(config.tools ?? builtinTools(run, config)),
      ...ask,
      ...workTools(config, workStore),
      ...workflowTools(run, config, workStore),
      ...memoryTools(run, config),
      ...teamTools(run, config),
      ...contextTools(run, config),
      ...artifactTools(run, config),
      ...visionTools(config),
      ...(config.extraTools ?? []),
    ]),
    context,
    policy,
    modeSource,
    ...(workStore === undefined ? {} : { workStore }),
  });
}
