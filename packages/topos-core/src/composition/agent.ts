/**
 * 组合根 · agent（运行层）。
 *
 * 这是 P1~P3 全部接缝的汇合点：进程层的端点与沙箱、工作区层的提示词与技能、
 * 会话层的日志、运行层的中止信号与工具面，在这里被装成一次真的能跑的运行。
 *
 * 四处装配决定写在这里，因为它们最容易被当成"细节"而丢掉：
 *
 *  1. **系统提示词由本层落成会话事件。** 不落这一条，模型请求里就没有系统提示词，
 *     或者更糟——有，但它没进日志，「模型可见即已记录」当场破功。指纹未变时
 *     `recordSystemPrompt` 不重复追加，因此每次运行都调它是安全的。
 *  2. **审批闸门一次运行一份。** 它带着本次运行的中止信号，也带着本次的裁决台账；
 *     挂到会话上，昨天那次运行的批准会影响今天。**不注入边界判定器即没有任何调用
 *     需要审批**——这是 design D7 明写的取舍，库不自带默认边界表。
 *  3. **没有端点就在装配处拒绝。** 让运行跑到第一次模型调用才发现没有传输层，
 *     会把一次装配失误伪装成端点故障。
 *  4. **运行索引由本层登记。** 运行标识只活在在途的帧头与 `run.started` 里，
 *     不落任何持久记录；不在这里登记，每个宿主就得自建一份互不相通的索引。
 */
import path from 'node:path';

import { DEFAULT_OUTPUT_DIRNAME, collectOutputDir } from '../artifact/collect.js';
import {
  attachAutoCompaction,
  attachContextPressure,
  attachSpillPolicy,
} from '../context/index.js';
import { injectWorkView, reclaimOrphanJobs } from '../work/index.js';
import { deriveMessages } from '../session/index.js';
import { AGENT_PRE_STEP, AGENT_TURN_STOPPING } from '../loop/events.js';
import {
  createCacheAssembler,
  createModelClient,
  type CacheAssemblerOptions,
} from '../model/index.js';
import type {
  ModelClient,
  ModelTelemetrySink,
  ModelTransport,
  RetryOptions,
} from '../model/index.js';
import type { PromptContext } from '../prompt/index.js';
import { recordSystemPrompt } from '../prompt/index.js';
import { runAgentLoop } from '../loop/index.js';
import type { ClaimSource, LoopRunResult, ToolKindResolver } from '../loop/index.js';
import { combineDisposers, type Disposer } from '../registry/index.js';
import { createApprovalGate } from '../security/index.js';
import type { ApprovalGate, BoundaryGuard, PermissionResponder } from '../security/index.js';
import type { InvariantOptions } from '../session/index.js';
import type { ModelVisibleEvent } from '../session/index.js';

import { announcedArtifacts } from './artifacts.js';
import { attachMemoryInjection, createMemoryStoreFor } from './memory.js';
import { CompositionError } from './errors.js';
import { assertActive } from './lifecycle.js';
import type { RunContext } from './run.js';
import {
  createToolSuite,
  createWorkStoreFor,
  type ToolSuite,
  type ToolSuiteConfig,
} from './tools.js';
import { instantiateExpertTools } from '../expert/index.js';
import { CONTEXT_TOOL_NAMES } from '../tools/index.js';

import { assembleAgentPrompt } from './prompt-sections.js';
import { expertCatalogOf, skillCatalogOf } from './catalog.js';
import { promptFlagsOf } from './prompt-flags.js';
import { BUILTIN_OPTIONAL_PROMPTS_DIR } from './prompts.js';
import { createSubagentSuite, type SubagentSuiteConfig } from './subagent-suite.js';
import {
  deliverPendingReports,
  type ReportInbox,
  type SubagentRegistry,
} from '../subagent/index.js';

/**
 * 上下文管理的装配配置。**整块可缺省即整块不装**——不给上限就没有任何一条策略会说话。
 *
 * `mode` **必填、无缺省**：压缩会改写模型看到的历史，这是个宿主必须自己做的决定。
 * 替它选 `auto`，用户会在某天发现自己的对话被悄悄折叠了；替它选 `notify`，
 * 长任务会照旧撞上限而死。两种默认都是替宿主背锅。
 */
export interface AgentContextConfig {
  /**
   * 上下文上限（token）。**只能由部署方给**：兼容端点既不在请求前告知窗口，
   * 也不随响应回传，它只存在于模型文档里。本包不猜，也不内置「模型名 → 上限」表——
   * 那种表换模型时会静默过期，而过期的上限比没有上限更危险。
   */
  readonly limitTokens: number;
  /** `auto` = 越阈就压；`notify` = 只发提醒，压不压由宿主决定。 */
  readonly mode: 'auto' | 'notify';
  /**
   * 运行时实例标识（一个进程/一次运行时实例一个）。锁据它判定未闭合的压缩
   * 是「正在进行」还是「孤儿」，因此**多实例部署下必须逐实例不同**。
   * 由调用方给而不是本层生成：组合根不该为此依赖 `node:crypto`。
   */
  readonly lifecycleId: string;
  /** 自动压缩的触发比例，缺省 `DEFAULT_AUTO_COMPACT_THRESHOLD`。 */
  readonly threshold?: number | undefined;
  /** 提醒的档位（可多档），缺省 `DEFAULT_PRESSURE_THRESHOLDS`。 */
  readonly thresholds?: readonly number[] | undefined;
  readonly keepRecentEvents?: number | undefined;
  /** 生成摘要用的模型，缺省与主对话同一个。摘要是便宜活，换个小模型很常见。 */
  readonly summaryModel?: string | undefined;
}

export interface AgentConfig extends ToolSuiteConfig {
  /** 端点上的模型名，原样透传给传输层。 */
  readonly modelName: string;
  /** 覆盖进程层的端点（同一进程里对不同运行用不同端点时用它）。 */
  readonly transport?: ModelTransport | undefined;
  readonly telemetry?: ModelTelemetrySink | undefined;
  readonly retry?: RetryOptions | undefined;
  /** 提示词缓存。缺省启用三处断点；`false` 表示整体关掉（端点明确不支持时）。 */
  readonly cache?: CacheAssemblerOptions | false | undefined;
  /** 边界判定器。**不给即没有任何调用需要审批**（design D7）。 */
  readonly boundary?: BoundaryGuard | undefined;
  /** 权限应答通道。**不给即结局为「不可用」**，而不是「拒绝」。 */
  readonly permission?: PermissionResponder | undefined;
  readonly approvalTimeoutMs?: number | undefined;
  /** 装配系统提示词时的插值与标志。 */
  readonly promptContext?: PromptContext | undefined;
  /**
   * 本次运行的专家。只消费 `promptSections`：把 optional 目录里点名的那些节
   * 追加进系统提示词。能力节不在这份清单里，写了会报错。
   */
  readonly expert?:
    | {
        readonly promptSections?: readonly string[] | undefined;
        /**
         * 这次运行**只许用这些工具**。给了就是权威：装配出来的最终工具表按它过滤。
         *
         * 为什么判定在这里而不是调用方先裁好再传：工具表是分槽拼起来的
         * （`createToolSuite` 之后还要追加子代理面），调用方手里那份是**第一个槽**，
         * 裁它只裁掉了八分之一。实测过的形态：只读专家白名单只有 `Read`，最终拿到
         * 8 个工具，含 `artifact_publish` 与 `subagent_start`。
         */
        readonly toolNames?: readonly string[] | undefined;
      }
    | undefined;
  /** `false` 表示不装系统提示词（宿主自己往日志里写）。 */
  readonly systemPrompt?: boolean | undefined;
  /** 本次用的模型档案 id（`config.json` 里那条）。只为落进日志，不参与装配。 */
  readonly modelProfileId?: string | undefined;
  /** 缓存断点②的内容（技能清单一类**会话内不变**的元数据）。 */
  readonly metadata?: readonly string[] | undefined;
  readonly maxTurns?: number | undefined;
  readonly maxToolFailures?: number | undefined;
  readonly maxOutputTokens?: number | undefined;
  readonly invariant?: InvariantOptions | undefined;
  readonly kindOf?: ToolKindResolver | undefined;
  readonly now?: (() => number) | undefined;
  /**
   * 约定输出目录（相对工作区根），缺省 `out`。
   *
   * 轮次结束时扫描它，其中的文件成为产物。给 `false` 即完全关掉自动收录——
   * 那意味着模型只能靠 `artifact_publish` 显式交付，摩擦更高但噪声更低。
   */
  readonly outputDir?: string | false | undefined;
  /** 上下文管理（提醒与自动压缩）。不给即两条策略都不装。 */
  readonly context?: AgentContextConfig | undefined;
  /**
   * 子代理面。**不给即整块不装**——多一个执行世界就多一份沙箱策略、多一套成本，
   * 那是部署方要显式选择的东西。
   */
  readonly subagent?: SubagentSuiteConfig | undefined;
}

export interface AgentRunOptions {
  /** 本次运行的起始输入。与 `claim` 二选一或并用。 */
  readonly input?: readonly ModelVisibleEvent[] | undefined;
  readonly claim?: ClaimSource | undefined;
}

export interface Agent {
  readonly tools: ToolSuite['tools'];
  readonly toolContext: ToolSuite['context'];
  readonly policy: ToolSuite['policy'];
  readonly modeSource: ToolSuite['modeSource'];
  readonly gate: ApprovalGate;
  readonly model: ModelClient;
  /** 跑完一次运行。返回终态、用量与全部工具结局。 */
  start(options?: AgentRunOptions): Promise<LoopRunResult>;
}

function transportOf(run: RunContext, config: AgentConfig): ModelTransport {
  const transport = config.transport ?? run.session.workspace.process.transport;
  if (transport === undefined) {
    throw new CompositionError(
      'MODEL_TRANSPORT_MISSING',
      `装配运行 ${run.runId} 的 agent 需要一个模型端点：请把实现了 ModelTransport 的对象` +
        '传给 createProcessContext({ transport }) 或 createAgent(run, { transport })。' +
        '本包不认识任何端点，也不会替部署方猜一个。',
    );
  }
  return transport;
}

function modelClientOf(run: RunContext, config: AgentConfig): ModelClient {
  return createModelClient({
    transport: transportOf(run, config),
    ...(config.events === undefined ? {} : { events: config.events }),
    ...(config.telemetry === undefined ? {} : { telemetry: config.telemetry }),
    ...(config.retry === undefined ? {} : { retry: config.retry }),
    ...(config.cache === false ? {} : { cache: createCacheAssembler(config.cache ?? {}) }),
  });
}

function approvalGateOf(run: RunContext, config: AgentConfig): ApprovalGate {
  return createApprovalGate({
    signal: run.signal,
    ...(config.boundary === undefined ? {} : { guard: config.boundary }),
    ...(config.permission === undefined ? {} : { permission: config.permission }),
    ...(config.approvalTimeoutMs === undefined ? {} : { timeoutMs: config.approvalTimeoutMs }),
  });
}

/**
 * 运行索引：`runId` → 落点，登记在**这一层**而不是留给宿主。
 *
 * 运行标识只活在帧头与 `run.started` 里，两者都是在途的；落盘的会话事件不含它，
 * 也不该含。少了这一步，"按运行标识找回现场"就只能由每个宿主各记一份，且互不相通。
 *
 * **写在跑之前**：运行崩掉之后仍然导得出现场，恰恰是现场导出最要紧的那个场合。
 * 因此它排在系统提示词之前——提示词装配失败也是一种"崩掉"。
 */
async function recordLocation(run: RunContext): Promise<void> {
  await run.session.workspace.process.runIndex.register({
    ...run.telemetry,
    startedAt: run.startedAt,
  });
}

/** 系统提示词：装配 → 落成会话事件。指纹未变则不追加，因此每次运行都调是安全的。 */
async function recordPrompt(run: RunContext, config: AgentConfig): Promise<void> {
  if (config.systemPrompt === false) {
    return;
  }
  const workspace = run.session.workspace;
  const assembled = await assembleAgentPrompt({
    fs: workspace.process.promptFs,
    core: await workspace.prompts.sections(),
    optionalDir: BUILTIN_OPTIONAL_PROMPTS_DIR,
    ...(config.expert?.promptSections === undefined
      ? {}
      : { expertSections: config.expert.promptSections }),
    flags: promptFlagsOf(config),
    /*
     * **清单在这里进提示词**，因为这是唯一一处两个宿主都必经、且拿得到工作区来源的地方。
     *
     * 缺省值不能省：`renderTemplate` 对缺变量是**抛错**（那是对的——把 `{{x}}` 原样
     * 发给模型更糟），于是任何一处不给，整份系统提示词当场装不出来。技能节几乎总是
     * 启用（`Skill` 在默认工具表里），所以这两个变量实际上是无条件必需的。
     *
     * 调用方给的同名变量仍然盖过它：展开在后的 `promptContext.vars` 说了算。
     */
    vars: {
      workspaceRoot: workspace.scope.root,
      skillCatalog: await skillCatalogOf(workspace.skills),
      expertCatalog: await expertCatalogOf(workspace.experts),
      ...config.promptContext?.vars,
    },
    ...(config.promptContext?.flags === undefined
      ? {}
      : { extraFlags: config.promptContext.flags }),
  });
  await recordSystemPrompt(run.session.log, assembled);
}

/**
 * 把这次运行用的模型记进会话日志。
 *
 * 与系统提示词同一条理由（"模型可见即已记录"）：模型名进了请求，就必须能从日志
 * 重建。**每次运行都记**而不是只在会话第一次记——那样换过模型的会话，后面几轮
 * 会被算在第一次那个模型头上。
 */
async function recordRunModel(run: RunContext, config: AgentConfig): Promise<void> {
  await run.session.log.append([
    {
      type: 'run.model',
      runId: run.runId,
      model: config.modelName,
      ...(config.modelProfileId === undefined ? {} : { profileId: config.modelProfileId }),
    },
  ]);
}

/**
 * 约定输出目录的收录：挂在**轮次终止**拦截点上，一次运行一份，跑完就摘。
 *
 * 三处取舍：
 *  1. **挂拦截点而不是写进主循环**：收录是交付面的事，循环不该认识产物。
 *     这正是四个拦截点存在的理由（design `topos-agent-loop` D1）。
 *  2. **轮次末而不是文件写入时**：写到一半的文件不该被当成交付物（design D1）。
 *  3. **`await next()` 之后才扫**：让链条上其余拦截器先跑完，收录看到的是
 *     这一轮最终的目录状态。
 *
 * 收录失败**不让轮次失败**：一次扫描出问题（目录权限、磁盘满）不该把一次
 * 本来干完了的运行拖下水。失败经通知事件如实说出来，而不是静默吞掉。
 */
function attachOutputCollector(run: RunContext, config: AgentConfig): Disposer | undefined {
  if (config.outputDir === false) {
    return undefined;
  }
  const workspace = run.session.workspace;
  const dir = path.join(workspace.scope.root, config.outputDir ?? DEFAULT_OUTPUT_DIRNAME);
  const bus = workspace.process.registry.events;
  return bus.use(AGENT_TURN_STOPPING, async (payload, next) => {
    await next();
    try {
      await collectOutputDir({
        // 收录到的每一件都要上线：宣告接在资料库的发布口上，两条产生路径共用。
        library: announcedArtifacts(run, config.events),
        fs: workspace.process.workspaceFs,
        dir,
        origin: { sessionId: payload.sessionId, runId: payload.runId },
      });
    } catch (error) {
      config.events?.({
        type: 'notice',
        level: 'warn',
        code: ARTIFACT_COLLECT_FAILED_CODE,
        message: `扫描约定输出目录失败，本轮的交付物没有被收录：${
          error instanceof Error ? error.message : String(error)
        }`,
      });
    }
  });
}

/** 收录失败的留痕码。结构化，消费者据它分流，不必匹配文案。 */
export const ARTIFACT_COLLECT_FAILED_CODE = 'topos.artifact.collect-failed';

/**
 * 上下文管理：提醒 + （按配置）自动压缩，同样是一次运行一份、跑完就摘。
 *
 * **提醒总是装，压缩看配置。** 两者不是二选一：宿主既想在界面上看到"快满了"、
 * 又想让运行自己撑过去，是完全正常的诉求。`notify` 模式下只有提醒，
 * 压不压由收到事件的人决定——那条路径不在本包里。
 *
 * 历史来源是**每次现读日志再投影**，不是缓存：压缩刚刚改过历史，缓存会让下一步
 * 拿着压缩前的估算做判断，于是要么白压一次，要么该压时不压。
 */
function attachContextManagement(run: RunContext, config: AgentConfig): Disposer | undefined {
  const context = config.context;
  if (context === undefined) {
    return undefined;
  }
  const log = run.session.log;
  const bus = run.session.workspace.process.registry.events;
  const emit = config.events ?? ((): void => undefined);
  const attached: Disposer[] = [
    attachContextPressure({
      bus,
      emit,
      limitTokens: context.limitTokens,
      history: async () => deriveMessages(log.sessionId, await log.records()).messages,
      ...(context.thresholds === undefined ? {} : { thresholds: context.thresholds }),
    }),
  ];
  if (context.mode === 'auto') {
    attached.push(
      attachAutoCompaction({
        bus,
        log,
        // **摘要那次调用不带提示词缓存。** 缓存装配器会为一条会话钉一个前缀基线，
        // 而每次压缩发出的前缀都不一样（历史本来就在变）——复用主对话那个客户端，
        // 同一次运行里的**第二次**压缩必然撞上"缓存前缀被改写"的守卫而失败。
        // 这不是绕过守卫：守卫保护的是主对话的缓存命中率，而摘要调用一次一个样，
        // 本来就没有可复用的前缀。
        llm: modelClientOf(run, { ...config, cache: false }),
        model: context.summaryModel ?? config.modelName,
        lifecycleId: context.lifecycleId,
        limitTokens: context.limitTokens,
        emit,
        ...(context.threshold === undefined ? {} : { threshold: context.threshold }),
        ...(context.keepRecentEvents === undefined
          ? {}
          : { keepRecentEvents: context.keepRecentEvents }),
        ...(config.telemetry === undefined ? {} : { telemetry: config.telemetry }),
        signal: run.signal,
      }),
    );
  }
  return combineDisposers(...attached);
}

/**
 * 工作项视图的每步注入：挂在**请求前**拦截点上，主循环一行不改。
 *
 * 三处取舍：
 *  1. **在 `next()` 之前注入**。视图要出现在这一步的模型历史里，晚一步就等于让模型
 *     带着上一轮的计划做决定。
 *  2. **注入是幂等的**（`work/view.ts` 按内容指纹判定）。树没变就不写——否则每一步
 *     都在制造新的冗余快照，而 P4 的压缩省下的空间会被它们吃回去。
 *  3. **注入失败不终止轮次**。清单没刷新最坏是模型少看一眼计划，把轮次打死则是
 *     凭空多出来的损失。失败经通知事件如实说出来。
 */
function attachWorkInjection(run: RunContext, config: AgentConfig): Disposer | undefined {
  if (config.work === undefined) {
    return undefined;
  }
  const store = config.work.store ?? createWorkStoreFor(run);
  const log = run.session.log;
  const bus = run.session.workspace.process.registry.events;
  return bus.use(AGENT_PRE_STEP, async (payload, next) => {
    // 与记忆注入同一条纪律：拦截器在进程级总线上，不认自己那次运行的话，
    // 并发的另一次运行会把它的计划刷进本运行的日志。
    if (payload.runId !== run.runId) {
      return next();
    }
    try {
      await injectWorkView({ log, items: await store.load() });
    } catch (error) {
      config.events?.({
        type: 'notice',
        level: 'warn',
        code: WORK_INJECT_FAILED_CODE,
        message: `刷新工作项视图失败，本步按上一份计划继续：${
          error instanceof Error ? error.message : String(error)
        }`,
      });
    }
    return next();
  });
}

/** 孤儿作业回收失败的留痕码。 */
export const ORPHAN_RECLAIM_FAILED_CODE = 'topos.work.orphan-reclaim-failed';

/**
 * 起跑之前先收掉上一个实例留下的孤儿作业。
 *
 * **顺序有意如此：先回收，再干活。** `layer-busy` 认的是 `in_progress`，
 * 一批没人收场的孤儿会把同层的新项**全部挡死**，而现象是「模型建了个项，
 * 说这一层有人占着位，但那个人早就不在了」。
 *
 * **不传 `jobs`。** 孤儿按定义握在**别的**实例手里，那些进程随那个实例一起没了，
 * 本进程没有可掐的东西；而本进程刚起来，自己的 `JobManager` 里本来就是空的。
 * 真正需要掐进程的是级联取消那条路（`work/cancel-on-cascade.ts`），不是这里。
 *
 * **失败不挡起跑。** 回收是清理，不是前提；一次写入被拒不该让这次运行起不来。
 */
async function reclaimOrphans(run: RunContext, config: AgentConfig): Promise<void> {
  const lifecycleId = config.work?.lifecycleId;
  if (config.work === undefined || lifecycleId === undefined) {
    return;
  }
  const notify = (message: string): void => {
    config.events?.({
      type: 'notice',
      level: 'warn',
      code: ORPHAN_RECLAIM_FAILED_CODE,
      message,
    });
  };
  try {
    const outcome = await reclaimOrphanJobs({
      store: config.work.store ?? createWorkStoreFor(run),
      lifecycleId,
      onFailure: (failure) => {
        notify(`回收孤儿作业 ${failure.workId} 失败：${failure.message}`);
      },
    });
    void outcome;
  } catch (error) {
    notify(
      `回收孤儿作业整批失败，本次运行照常起跑：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

/** 视图注入失败的留痕码。结构化，消费者据它分流，不必匹配文案。 */
export const WORK_INJECT_FAILED_CODE = 'topos.work.inject-failed';

/**
 * 记忆的每步注入。与工作项视图挂同一个拦截点，取舍逐条写在 `memory.ts` 里。
 *
 * **`inject: false` 只关注入、不关工具面**：那时模型仍写得进查得到，只是不会有
 * 东西被主动塞进上下文。两件事分开，是因为"别自动往上下文里塞"与"别用记忆"
 * 是两个不同的部署决定。
 */
function attachMemoryInject(run: RunContext, config: AgentConfig): Disposer | undefined {
  if (config.memory === undefined || config.memory.inject === false) {
    return undefined;
  }
  return attachMemoryInjection({
    run,
    store: config.memory.store ?? createMemoryStoreFor(run),
    ...(config.memory.injectLimit === undefined ? {} : { limit: config.memory.injectLimit }),
    onNotice: (notice) => {
      config.events?.({ type: 'notice', level: 'warn', ...notice });
    },
  });
}

/**
 * 溢出策略：与收录器同一个形态——注册在进程级总线上，一次运行一份，跑完就摘。
 *
 * **默认装上。** 不装的后果是一次 `yes` 就能把上下文撑爆，而这不是一个部署方
 * 应当默认承担的风险；要自己接管截断的宿主显式给 `spill: false`。
 */
function attachSpill(run: RunContext, config: AgentConfig): Disposer | undefined {
  if (config.spill === false) {
    return undefined;
  }
  const runtime = run.session.workspace.process;
  return attachSpillPolicy({
    bus: runtime.registry.events,
    blobs: runtime.blobs,
    ...(config.outputLimit === undefined ? {} : { limit: config.outputLimit }),
  });
}

/**
 * 这次装配是不是以**团队成员**的身份跑的。团长与单人会话都返回 `undefined`。
 *
 * 只用来做一件事：**成员装不上子代理工具面**。
 *
 * 为什么把禁令做在装配层而不是工具里再判一次——`subagent_start` 不走 `work_create`，
 * 它自己直接写工作项（`subagent-tools.ts` 拿的是裸 `WorkStore`），因此
 * `team/authority.ts` 那道闸**根本够不着它**。在工具内部补一道判定就成了第二处判定，
 * 而两处判定必然漂移；不给这个工具，则是一条**表达不出来**的禁令——模型的工具表里
 * 没有它，提示词里怎么说都没用。
 *
 * 这条禁令是编排权的定义本身（裁决原话：子代理「是按成员数展开的扇出，正是编排权要防的
 * 东西」），与放开 `job` 那条恰成对照：那一条只降低可观测性，这一条真的减少能力。
 */
function memberOf(config: AgentConfig): string | undefined {
  return config.team?.actor.role === 'member' ? config.team.actor.member : undefined;
}

export function createAgent(run: RunContext, config: AgentConfig): Agent {
  assertActive(run, `装配运行 ${run.runId} 的 agent`);
  const suite = createToolSuite(run, config);
  // 子代理面接在工具面之后：它要知道**当前这次装配认识哪些工具名**，
  // 才能按专家的白名单去筛——白名单里写了一个本次没装的工具，那是配置错误，
  // 而这件事只有在这里才判得出来。
  const subagents =
    config.subagent === undefined || memberOf(config) !== undefined
      ? undefined
      : createSubagentSuite(
          run,
          config,
          // 把**装好的那批工具**一并交下去：专家白名单要裁的就是它们。
          {
            ...config.subagent,
            inheritedTools: suite.tools,
            // **同一个实例**：各造一份的话两边基线互不知情，一方写完
            // 另一方下次 diff 会把早就存在的项报成一次刚发生的新增。
            ...(suite.workStore === undefined ? {} : { workStore: suite.workStore }),
          },
          suite.tools.map((tool) => tool.name),
        );
  const model = modelClientOf(run, config);
  const gate = approvalGateOf(run, config);
  /**
   * **循环拿的必须是合并过的那一份。**
   *
   * 曾经不是：子代理工具只并进了下面转出的 `tools`，而 `runLoop` 收的是原始
   * `suite`。后果极其安静——宿主自查（读 `agent.tools`）看得见子代理，模型请求的
   * 工具表里却一条都没有，于是模型如实回答"我没有派生子代理的能力"，
   * 而装配方确信自己装上了。两处必须是同一个对象，不是两份长得像的。
   */
  const assembled: ToolSuite =
    subagents === undefined
      ? suite
      : Object.freeze({ ...suite, tools: Object.freeze([...suite.tools, ...subagents.tools]) });
  /*
   * **白名单在出口上过一遍**，不在任何一个中间槽上。
   *
   * 装配是分槽拼的，而白名单此前只裁第一个槽——其后的 ask / work / workflow /
   * memory / team / context / artifact / extra 八类，加上这里刚追加的子代理面，
   * 全部绕过了它。专家配置里 `tools` 是必填字段，解析器那句注释写得很死：
   * 「白名单缺席不等于全都给」。既然如此，它就得管住最终这张表。
   *
   * 用 `instantiateExpertTools` 而不是再写一遍 `.filter`：那个函数是白名单的规范
   * 实现（顺序取自专家的声明，不取工具池），此前全仓零调用者——第二份实现正是
   * 这次漏裁的由来。
   */
  const loopSuite: ToolSuite = expertScoped(assembled, config.expert?.toolNames);

  return Object.freeze({
    tools: loopSuite.tools,
    toolContext: suite.context,
    policy: suite.policy,
    modeSource: suite.modeSource,
    gate,
    model,

    async start(options: AgentRunOptions = {}): Promise<LoopRunResult> {
      assertActive(run, `启动运行 ${run.runId}`);
      await recordLocation(run);
      await recordPrompt(run, config);
      await recordRunModel(run, config);
      await reclaimOrphans(run, config);
      // 拦截器随本次运行来去：注册在进程级总线上，跑完必须摘掉，
      // 否则一个跑几小时的宿主会攒下几千个指向已结束运行的收录器。
      const attached = [
        attachOutputCollector(run, config),
        attachSpill(run, config),
        attachContextManagement(run, config),
        attachWorkInjection(run, config),
        attachMemoryInject(run, config),
        subagents?.attach(),
      ].filter((disposer): disposer is Disposer => disposer !== undefined);
      try {
        return await runLoop(run, config, model, gate, loopSuite, options);
      } finally {
        // **先把人等回来，再摘钩子**：摘了之后就再没有人排空收件箱了。
        await settleSubagents(run, subagents);
        combineDisposers(...attached)();
      }
    },
  });
}

/**
 * 收尾前把**在飞的子代理**等回来，再把收件箱最后排空一次。
 *
 * 不等的后果实测过，是同时发生的三件事：子会话继承了父运行的中止信号，宿主一
 * `run.dispose()` 它就变成 `interrupted`、`summary` 为空（活干了一半被掐死）；
 * 报告落进一个再也不会被排空的收件箱（排空钩子挂在步首，且随本次运行摘掉，而
 * 收件箱与账本都是按运行造的），模型永远看不到；而 `subagent_start` 的返回值
 * 还明写着「它的报告完成后会自己出现在你的上下文里」。
 *
 * **等待不设人造超时**：子代理自己有轮数预算，用户按停会经中止信号一路传下去，
 * 两条路都会让这里解开。再叠一个墙钟只会多一种说不清的收场。
 *
 * 报告进的是**会话日志**，所以这一轮来不及用上它，下一轮却看得见——那份工作不再白做。
 * 模型想在**本轮**用上结论，路是 `subagent_wait`（那是它自己的决定）。
 *
 * **收尾不许把运行拖下水**：等待或投递出问题，最多是少看一眼报告。
 */
/**
 * 按专家白名单裁最终工具表。没给白名单（父代理那一档）就原样返回。
 *
 * **上下文回读是唯一的豁免**，而且必须是豁免：`blob_read` 装不装取决于**部署方**
 * 开没开溢出（`contextTools` 的门是 `spill === false`），而 `resolveExpertConfig`
 * 对未注册的工具名是**抛错**不是过滤——于是专家配置里写上它，在关掉溢出的部署里
 * 整个专家当场解析失败。也就是说专家**没有办法安全地声明它**，按白名单裁掉就等于
 * 「谁都别想读回自己被换走的输出」，而溢出是默认开着的。
 *
 * 它也确实不给任何新能力：读回的是这次运行自己产出、被策略换成预览的那段内容，
 * 白名单里的工具本来就已经把它拿到过一次。
 *
 * **豁免只此一处、且点名**——原来那个缺口正是"没点名的豁免"：白名单只裁了第一个槽，
 * 其余八类顺带全被放行，而没有任何地方写着它们被放行了。
 */
function expertScoped(suite: ToolSuite, toolNames: readonly string[] | undefined): ToolSuite {
  if (toolNames === undefined) {
    return suite;
  }
  const allowed = [...toolNames, ...CONTEXT_TOOL_NAMES.filter((name) => !toolNames.includes(name))];
  return Object.freeze({
    ...suite,
    tools: instantiateExpertTools({ toolNames: allowed }, suite.tools),
  });
}

async function settleSubagents(
  run: RunContext,
  subagents: { registry: SubagentRegistry; inbox: ReportInbox } | undefined,
): Promise<void> {
  if (subagents === undefined) {
    return;
  }
  try {
    await subagents.registry.waitFor();
    await deliverPendingReports({ log: run.session.log, inbox: subagents.inbox });
  } catch {
    // 见上：少一份报告，比把一次跑完了的运行拖成失败便宜得多。
  }
}

function runLoop(
  run: RunContext,
  config: AgentConfig,
  model: ModelClient,
  gate: ApprovalGate,
  suite: ToolSuite,
  options: AgentRunOptions,
): Promise<LoopRunResult> {
  return runAgentLoop({
    runId: run.runId,
    log: run.session.log,
    model,
    modelName: config.modelName,
    tools: suite.tools,
    toolContext: suite.context,
    // 拦截点走进程级注册面：工作项注入、记忆注入将来挂在这里，不动主循环一行。
    bus: run.session.workspace.process.registry.events,
    gate,
    signal: run.signal,
    ...(options.input === undefined ? {} : { input: options.input }),
    ...(options.claim === undefined ? {} : { claim: options.claim }),
    ...(config.events === undefined ? {} : { events: config.events }),
    ...(config.metadata === undefined ? {} : { metadata: config.metadata }),
    ...(config.maxTurns === undefined ? {} : { maxTurns: config.maxTurns }),
    ...(config.maxToolFailures === undefined ? {} : { maxToolFailures: config.maxToolFailures }),
    ...(config.maxOutputTokens === undefined ? {} : { maxOutputTokens: config.maxOutputTokens }),
    ...(config.invariant === undefined ? {} : { invariant: config.invariant }),
    ...(config.kindOf === undefined ? {} : { kindOf: config.kindOf }),
    ...(config.now === undefined ? {} : { now: config.now }),
  });
}
