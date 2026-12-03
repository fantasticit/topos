/**
 * 组合根 · agent（运行层）。
 *
 * 这是 P1~P3 全部接缝的汇合点：进程层的端点与沙箱、工作区层的提示词与扩展资产、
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
import type { SandboxMode } from '../exec/index.js';
import type { CacheAssemblerOptions } from '../model/index.js';
import type {
  ModelClient,
  ModelRateLimiter,
  ModelTelemetrySink,
  ModelTransport,
  RetryOptions,
} from '../model/index.js';
import type { PromptContext, PromptSectionOverride } from '../prompt/index.js';
import { recordSystemPrompt } from '../prompt/index.js';
import { defaultToolKind, oneShotClaim, runAgentLoop, runToolDefinitionOf } from '../loop/index.js';
import type {
  AgentEventSink,
  ClaimSource,
  LoopRunResult,
  LoopToolDeferral,
  ToolKindResolver,
} from '../loop/index.js';
import { toolPresentationReceiptEvent } from '../protocol/tool-presentation.js';
import { createApprovalGate } from '../security/index.js';
import type {
  ApprovalGate,
  ApprovalPolicyRuntime,
  BoundaryGuard,
  PermissionResponder,
} from '../security/index.js';
import type { InvariantOptions } from '../session/index.js';
import type { ModelVisibleEvent } from '../session/index.js';

import { installAgentExtensions, type AgentExtension } from './agent-extensions.js';
import type { DerivedRunProjector } from './derived-run.js';
import { attachRunInterceptors, type RunInterceptor } from './interceptors.js';
import { modelClientOf } from './model-client.js';
import { assertActive } from './lifecycle.js';
import type { RunContext } from './run.js';
import { createToolSuite, type ToolSuite, type ToolSuiteConfig } from './tools.js';
import { instantiateExpertTools, personaOverrideOf } from '../expert/index.js';
import type { AgentDefinition } from '../expert/index.js';
import type { Tool } from '../tools/index.js';

import { deferredCapabilityIndexOf, splitDeferredSections } from './deferred-prompt.js';
import { createDeferralRuntime, type DeferralRuntime } from './deferred-runtime.js';
import { restoreExpansions } from './deferred-session.js';
import {
  planDeferral,
  type DeferredGroupFallback,
  type DeferredGroupRejection,
  type DeferredToolGroup,
} from './deferred-tools.js';
import { assembleAgentPrompt, renderAgentSections } from './prompt-sections.js';
import { promptFlagsOf } from './prompt-flags.js';
import { promptVarsOf } from './prompt-vars.js';

export interface AgentConfig extends ToolSuiteConfig {
  /** 实际所选来源的历史快照，由组合根提供。 */
  readonly modelSource?: { readonly sourceKey: string; readonly sourceTitle: string };
  /** 端点上的模型名，原样透传给传输层。 */
  readonly modelName: string;
  /** 覆盖进程层的端点（同一进程里对不同运行用不同端点时用它）。 */
  readonly transport?: ModelTransport | undefined;
  readonly telemetry?: ModelTelemetrySink | undefined;
  readonly retry?: RetryOptions | undefined;
  /**
   * 模型请求的限流闸。**不给即不限流**（撞了仍走重试，行为与从前一字不差）——
   * 本包不猜额度，理由与模型上下文上限一字不差：不同端点、
   * 不同套餐的 RPM 不同，且只写在各家文档里，猜出来的表换端点那天会静默过期。
   *
   * 收的是**一个实例**而不是一个数字，这一点是整条机制的要害：额度是端点上的一份
   * 共享资源，因此"共享"必须是同一个对象。派生运行（`childAgentConfig`）与组内成员
   * （`memberAgentConfig`）都靠 `...base` 把它原样带下去，于是父子、成员之间共用
   * 同一份额度；给数字的话，每一次 `createAgent` 各造一个闸，四个派生运行就把
   * 15/min 变成 4 × 15/min——限了等于没限。
   *
   * 想让整个进程共用一份，就在宿主那边造一次、交给所有运行；想让每个任务各领一份，
   * 就每个任务造一个。**这个范围由部署方划**，本层不替它决定。
   */
  readonly rateLimiter?: ModelRateLimiter | undefined;
  /** 提示词缓存。缺省启用三处断点；`false` 表示整体关掉（端点明确不支持时）。 */
  readonly cache?: CacheAssemblerOptions | false | undefined;
  /** 边界判定器。**不给即没有任何调用需要审批**（design D7）。 */
  readonly boundary?: BoundaryGuard | undefined;
  /**
   * 按本次 agent 白名单裁剪后的最终工具对象构造边界判定器。
   *
   * 外部工具运行时不能只按名称认领审批策略：同名宿主工具可能在冲突隔离后继续存在。
   * 因此工厂在最终工具表确定后求值，并让贡献方用对象身份建立这一次 agent 的审批视图。
   */
  readonly boundaryForTools?: ((tools: readonly Tool[]) => BoundaryGuard) | undefined;
  /**
   * 所有工具槽（含 `agentExtensions`）合并后、专家白名单裁剪前依次执行的最终化器。
   * 返回值是下一条最终化器的输入；全部完成后 core 统一拒绝残留的重复名称。
   */
  readonly toolFinalizers?: readonly ToolFinalizer[] | undefined;
  /** 权限应答通道。**不给即结局为「不可用」**，而不是「拒绝」。 */
  readonly permission?: PermissionResponder | undefined;
  /** 用户/工作区共用的审批策略层；与沙箱模式相互独立。 */
  readonly approvalPolicy?: ApprovalPolicyRuntime | undefined;
  readonly approvalTimeoutMs?: number | undefined;
  /** 装配系统提示词时的插值与标志。 */
  readonly promptContext?: PromptContext | undefined;
  /**
   * 按名**替换**掉的提示词节。白名单今天只有 `persona`，点名别的当场抛
   * （`prompt/override.ts`）。
   *
   * 与 `expert.definition` 是同一条路的两个入口：宿主手里直接就有一份覆盖时走这个，
   * 从一份 `agents/<name>.md` 来时走那个（正文由 `personaOverrideOf` 转成覆盖）。
   * 合并在 `overridesOf` 一处，两者同时点名 `persona` 时装配当场失败。
   */
  readonly promptOverrides?: readonly PromptSectionOverride[] | undefined;
  /**
   * 本次运行的专家。
   */
  readonly expert?:
    | {
        /**
         * 这次运行的 agent 定义（一份 `agents/<name>.md`，经 `parseAgentDefinition`）。
         *
         * **它的正文替换 `persona` 那一节**，不是追加。转换在 `recordPrompt` 里由
         * `personaOverrideOf` 做，白名单校验与「原节剔出装配面」仍住在
         * `prompt/override.ts`——这里一个判断都不加，多一道判断只会造出第二个真相。
         *
         * 与 `promptOverrides` 是同一条路的两个入口：宿主直接给覆盖走那个，
         * 从一份 md 文件来走这个。两者同时点名 `persona` 时装配当场失败
         * （`assertUniqueIds` 抛 `DUPLICATE_SECTION_ID`），不挑一边赢。
         */
        readonly definition?: AgentDefinition | undefined;
        /**
         * 这次运行**只许用这些工具**。给了就是权威：装配出来的最终工具表按它过滤。
         *
         * 为什么判定在这里而不是调用方先裁好再传：工具表是分槽拼起来的
         * （`createToolSuite` 之后还要追加派生运行面），调用方手里那份是**第一个槽**，
         * 裁它只裁掉了八分之一。实测过的形态：只读专家白名单只有 `Read`，最终拿到
         * 8 个工具，其中两件由插件贡献（那条路同样绕过第一个槽）。
         */
        readonly toolNames?: readonly string[] | undefined;
      }
    | undefined;
  /** `false` 表示不装系统提示词（宿主自己往日志里写）。 */
  readonly systemPrompt?: boolean | undefined;
  /**
   * 历史里的图内联进一次请求的总字节预算，从新往旧取，超出的旧图不内联。缺省
   * `DEFAULT_INLINE_IMAGE_BUDGET_BYTES`（16 MiB）。只在主模型收图时起作用。
   */
  readonly inlineImageBudgetBytes?: number | undefined;
  /** 本次用的模型档案 id（`config.json` 里那条）。只为落进日志，不参与装配。 */
  readonly modelProfileId?: string | undefined;
  /** 缓存断点②的内容（扩展清单一类**会话内不变**的元数据）。 */
  readonly metadata?: readonly string[] | undefined;
  readonly maxTurns?: number | undefined;
  readonly budgetMs?: number | undefined;
  readonly maxToolFailures?: number | undefined;
  /** 「跑了但没跑完」那一档（超时）的预算。与上面那份是两把尺子，松紧本就不同。 */
  readonly maxRetryableFailures?: number | undefined;
  readonly maxOutputTokens?: number | undefined;
  readonly contextWindowTokens?: number | undefined;
  readonly temperature?: number | undefined;
  readonly topP?: number | undefined;
  readonly thinking?: import('../protocol/thinking.js').ThinkingRequest | undefined;
  readonly invariant?: InvariantOptions | undefined;
  readonly kindOf?: ToolKindResolver | undefined;
  readonly now?: (() => number) | undefined;
  /**
   * **派生运行的扩展点**（`composition/agent-extensions.ts`）。
   *
   * 与 `toolExtensions` 的差别只有一条，而那一条是要害：**它在工具面装好之后、
   * 专家白名单裁剪之前求值一次**，因此它交出来的东西可以同时是工具**和**钩子
   * （拦截器 / 起跑前 / 认领源 / 收场），且全部闭着同一个实例。工具贡献那个口子
   * 站不到这个点上——它在 `createToolSuite` 内部求值，那时 suite 还不存在。
   *
   * **做成配置字段而不是全局注册表**，理由与工具一致（`@topos/core/extension`
   * 的文件头写着）：它贡献的工具要受专家白名单裁剪，而白名单是**按运行**的；
   * 做成全局注册表就等于让"这次运行有哪些工具"从配置里答不出来。
   *
   * **随 `...base` 一层层传下去**，与 `toolExtensions` / `extensions` 同一条路：
   * 派生出去的运行（派生运行、组内成员）拿到同一批扩展。这不需要额外的裁剪——
   * **每条扩展按自己的配置决定装不装**，而派生配置里该关的东西早就关掉了
   * （派生配置由各自的 owner 裁掉不该继承的扩展配置）。
   * 靠"别继承"来关一块能力是第二处判定，而两处判定必然漂移。
   */
  readonly agentExtensions?: readonly AgentExtension[] | undefined;
  /**
   * **派生运行的投影器**（`composition/derived-run.ts`）。
   *
   * 由插件在运行附件里挂上，随 `...base` 传给派生运行；派生方经 `projectDerivedRunConfig`
   * 依次调用，让每块能力在「被派生」时裁掉自己不该被继承的配置键与提示词标志。
   * 只许收窄，越界即抛。主运行自己不经过它。
   */
  readonly derivedRunProjectors?: readonly DerivedRunProjector[] | undefined;
  /** 由统一插件目录按本次 AgentConfig 显式递入的运行拦截器。 */
  readonly runInterceptors?: readonly RunInterceptor[] | undefined;
  /** 已启用扩展声明的专家可选工具；只会追加本轮实际存在的工具。 */
  readonly optionalExpertToolNames?: readonly string[] | undefined;
  /** 本次运行工具的严格上限；缺省不限制，空集合禁用全部，贡献方不能扩充。 */
  readonly availableToolNames?: readonly string[] | undefined;
  /**
   * 延迟加载组（`openspec/changes/topos-deferred-capabilities`）。纯数据，来源由组合根定
   * （今天从已启用插件的 manifest 汇总）；随 `...base` 下传到派生运行。
   * 不给或本次一组都没激活 → 行为与今天逐字相同。
   */
  readonly deferredToolGroups?: readonly DeferredToolGroup[] | undefined;
  /**
   * 组合根汇总时就退回常驻的组与原因。core 只在这一组的工具确实在本次最终工具表上、且本次运行
   * 本来就会延迟时留痕；派生运行经 `projectDerivedRunConfig` 时被摘掉，不照抄父运行的留痕。
   */
  readonly deferredToolGroupRejections?: readonly DeferredGroupRejection[] | undefined;
}

export type ToolFinalizer = (tools: readonly Tool[]) => readonly Tool[];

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

function approvalGateOf(
  run: RunContext,
  config: AgentConfig,
  tools: readonly Tool[],
): ApprovalGate {
  const boundary = config.boundaryForTools?.(tools) ?? config.boundary;
  return createApprovalGate({
    signal: run.signal,
    ...(boundary === undefined ? {} : { guard: boundary }),
    ...(config.permission === undefined ? {} : { permission: config.permission }),
    ...(config.approvalPolicy === undefined ? {} : { policy: config.approvalPolicy }),
    ...(config.approvalTimeoutMs === undefined ? {} : { timeoutMs: config.approvalTimeoutMs }),
    /*
     * **无人值守时的预先批准。** 越界类别那条，闸门只**携带**它、不使用它——`authorize()`
     * 仍然原样产生 `unavailable` / `no-channel` 并归档（四态一个都没退化），处置发生在
     * `loop/pipeline.ts` 那个强制点上。例外是 `networkAccess` 那一格：闸门把它交给审批策略，
     * 放行来源记 `task-preapproval`（openspec「按任务放开只读网络取用」design §1.5）。
     *
     * 走闸门而不是另开一条平行传递路径：闸门本来就是从组合根一路传到管线的那个对象。
     * 缺省即"这一场没有预先批准"，与今天（无人可问就停住）的行为一字不差。
     */
    ...(config.preapproval === undefined ? {} : { preapproval: config.preapproval }),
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

/**
 * 系统提示词：装配 → 落成会话事件。指纹未变则不追加，因此每次运行都调是安全的。
 *
 * **`mode` 必须是已解析的那个**（`ToolSuite.policy.mode`），不是 `config` 上那三个
 * 原始字段中的任何一个：优先级是 `approvedMode > sessionMode > deploymentMode`，
 * 拿其中任何一档去判，都会在另外两档有值时让提示词说出与真实边界相反的话。
 * 它因此由 `createAgent` 从已经装好的工具面上取，而不是从配置里现推一遍。
 */
async function recordPrompt(
  run: RunContext,
  config: AgentConfig,
  mode: SandboxMode,
  deferral: DeferralRuntime | undefined,
): Promise<readonly DeferredGroupFallback[]> {
  if (config.systemPrompt === false) {
    return [];
  }
  const workspace = run.session.workspace;
  const overrides = overridesOf(config);
  const all = await workspace.prompts.sections();
  // 防御检查：节不在本次装配里的组退回常驻（组合根的提示词目录可能被平台剔除过）。
  const fallbacks = deferral?.demoteMissingSections(all) ?? [];
  const active = deferral?.active ?? [];
  const split = splitDeferredSections(all, active);
  const options = {
    core: split.kept,
    flags: promptFlagsOf({ ...config, mode, deferredCapabilityCount: active.length }),
    /*
     * **核心闭集只剩 `workspaceRoot` 一个了。**
     *
     * 可复用指令清单与协作角色变量随对应能力走了，专家清单随派生执行的那个插件——闭集的判据是
     * "core 自己 `prompts/` 里插值到的那些"，节走了变量就必须跟着走，
     * 否则核心那份兜底值会**压掉**插件递进来的真值（那一节照常渲染、事实被掏空）。
     *
     * 翻译本身在 `promptVarsOf` 里，**这里一个字都不拼**：那是闭集的唯一产出处，
     * 与标志那一侧的 `promptFlagsOf` 同一形态。插件的变量走 `extraVars`，
     * 重名当场拒绝（`assertNoShadowedVars`）——核心闭集不许被悄悄改写。
     */
    /*
     * **环境表递进去只为一件事**：从中取出运行时清单摆进提示词。
     * 从前那一节写的是「这台机器上有什么，看 `TOPOS_RUNTIMES`」——而模型看不了
     * 环境变量，实测它把那串大写字母当文件去读，然后停下来说"环境未知"。
     */
    vars: promptVarsOf({
      workspaceRoot: workspace.scope.root,
      ...(config.env === undefined ? {} : { env: config.env }),
      deferredCapabilityIndex: deferredCapabilityIndexOf(active),
    }),
    ...(config.promptContext?.flags === undefined
      ? {}
      : { extraFlags: config.promptContext.flags }),
    ...(config.promptContext?.vars === undefined ? {} : { extraVars: config.promptContext.vars }),
    /*
     * **覆盖递到底，不在这一层做任何判断**：白名单与「原节剔出装配面」都住在
     * `prompt/override.ts`，这里多加一道判断只会造出第二个真相。
     */
    ...(overrides.length === 0 ? {} : { overrides }),
  };
  await recordSystemPrompt(run.session.log, assembleAgentPrompt(options));
  // 剔出去的节用**同一份**上下文渲染，留给加载工具随结果送达（`tool.result` 本身就是模型可见事件）。
  deferral?.deliver(
    new Map(
      [...split.deferred].map(([key, sections]) => [key, renderAgentSections(options, sections)]),
    ),
  );
  return fallbacks;
}

/**
 * 本次运行的全部覆盖：宿主直接给的那些 + agent 定义的正文换成的那一份。
 *
 * **两者拼在一起交给装配，不在这里挑一边赢**：同时点名 `persona` 时
 * `assertUniqueIds` 会抛 `DUPLICATE_SECTION_ID`，与「两个目录贡献同一个 id」
 * 走同一条既有裁决。在这里加一条优先级，等于让"哪一份人格算数"多出一个
 * 只写在代码里、任何配置都看不出来的答案。
 */
function overridesOf(config: AgentConfig): readonly PromptSectionOverride[] {
  const definition = config.expert?.definition;
  return [
    ...(config.promptOverrides ?? []),
    ...(definition === undefined ? [] : [personaOverrideOf(definition)]),
  ];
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
      ...(config.modelSource === undefined ? {} : { source: { ...config.modelSource } }),
      runId: run.runId,
      model: config.modelName,
      ...(config.modelProfileId === undefined ? {} : { profileId: config.modelProfileId }),
      ...(config.thinking === undefined ? {} : { thinking: config.thinking }),
      ...(config.modelInputModalities === undefined
        ? {}
        : { inputModalities: [...config.modelInputModalities] }),
    },
  ]);
}

/** 首条 `run.tools`：只记**已广告**的工具（延迟组未展开的那几件不在第一步的表上）。 */
async function recordRunTools(
  run: RunContext,
  suite: ToolSuite,
  deferral: DeferralRuntime | undefined,
  fallbacks: readonly DeferredGroupFallback[],
): Promise<void> {
  const advertised = deferral?.advertised(suite.tools) ?? suite.tools.map((tool) => tool.name);
  await run.session.log.append([
    {
      type: 'run.tools',
      runId: run.runId,
      // 按广告顺序：与 `createRunState` 发给模型的那一张逐项一致。
      tools: advertised.flatMap((name) => {
        const tool = suite.tools.find((one) => one.name === name);
        return tool === undefined ? [] : [runToolDefinitionOf(tool)];
      }),
      // 退回常驻的组：记账事件，不进对话流；同一会话同组同原因只记一次（`restoreExpansions`）。
      ...(fallbacks.length === 0 ? {} : { deferredFallbacks: fallbacks }),
    },
  ]);
}

/**
 * 模型流在工具真正执行前就会发 `tool.pending`，那一层只认工具名。
 * 在最终工具表确定后装饰同一个事件出口，在首次工具帧之后追加通用展示物化回执。
 * 冻结的工具事件载荷一个字段也不改；这里也不解释 title/tone/icon 或按名字猜所有者。
 */
function presentedEventSink(
  sink: AgentEventSink | undefined,
  tools: readonly Tool[],
): AgentEventSink | undefined {
  if (sink === undefined) {
    return undefined;
  }
  const presentations = new Map(
    tools.flatMap((tool) =>
      tool.uiPresentation === undefined
        ? []
        : [[tool.name, { uiPresentation: tool.uiPresentation, owner: tool.owner }] as const],
    ),
  );
  const presented = new Set<string>();
  return (event) => {
    sink(event);
    if (
      (event.type === 'tool.pending' ||
        event.type === 'tool.started' ||
        event.type === 'tool.finished') &&
      !presented.has(event.callId)
    ) {
      const presentation = presentations.get(event.name);
      if (presentation !== undefined) {
        presented.add(event.callId);
        // owner 随实时回执下发：界面据此判定「同 owner 的卡片才可吸收这张工具卡」（G2 / U6）。
        sink(
          toolPresentationReceiptEvent({
            callId: event.callId,
            uiPresentation: presentation.uiPresentation,
            ...(presentation.owner === undefined ? {} : { owner: presentation.owner }),
          }),
        );
      }
    }
  };
}

export function createAgent(run: RunContext, config: AgentConfig): Agent {
  assertActive(run, `装配运行 ${run.runId} 的 agent`);
  const suite = createToolSuite(run, config, { expertToolNames: config.expert?.toolNames });
  /*
   * **派生运行的注册点在这里求值**，位置是刻意的：工具面已经装好（贡献方要拿它当
   * 白名单的裁剪源、要拿同一份条目存储），而 `expertScoped` 还没跑（贡献的工具
   * 必须被白名单裁得到）。`composition/agent-extensions.ts` 的文件头写着为什么
   * 只有这个点站得住——两个既有扩展面各自钉死在它的两侧。
   *
   * **core 自己一条都不带**：收孤儿、派生运行面、成员名册三条已经分别搬进
   * 对应能力的 owner，由组合根写进 `agentExtensions`。
   */
  const installed = installAgentExtensions({ run, config, suite }, config.agentExtensions ?? []);
  /**
   * **循环拿的必须是合并过的那一份。**
   *
   * 曾经不是：派生运行工具只并进了下面转出的 `tools`，而 `runLoop` 收的是原始
   * `suite`。后果极其安静——宿主自查（读 `agent.tools`）看得见派生运行，模型请求的
   * 工具表里却一条都没有，于是模型如实回答"我没有派生派生运行的能力"，
   * 而装配方确信自己装上了。两处必须是同一个对象，不是两份长得像的。
   */
  const assembled: ToolSuite =
    installed.tools.length === 0
      ? suite
      : Object.freeze({ ...suite, tools: Object.freeze([...suite.tools, ...installed.tools]) });
  /*
   * **白名单在出口上过一遍**，不在任何一个中间槽上。
   *
   * 装配是分槽拼的，而白名单此前只裁第一个槽——其后的 ask / 能力块 / 协作 /
   * extra / 能力块贡献的那些，加上这里刚追加的派生运行面，
   * 全部绕过了它。专家配置里 `tools` 是必填字段，解析器那句注释写得很死：
   * 「白名单缺席不等于全都给」。既然如此，它就得管住最终这张表。
   *
   * 用 `instantiateExpertTools` 而不是再写一遍 `.filter`：那个函数是白名单的规范
   * 实现（顺序取自专家的声明，不取工具池），此前全仓零调用者——第二份实现正是
   * 这次漏裁的由来。
   */
  const finalized: ToolSuite = Object.freeze({
    ...assembled,
    tools: finalizeAgentTools(assembled.tools, config.toolFinalizers ?? []),
  });
  const expertSuite: ToolSuite = expertScoped(
    finalized,
    config.expert?.toolNames,
    config.optionalExpertToolNames,
  );
  /*
   * **延迟加载在白名单之后判定**：激活判据看的是这张最终表；加载工具追加在白名单裁剪之后，
   * 因此不会被裁掉。它必须在下面三份按名快照（展示回执、审批、类别）之前并进全集。
   */
  const allowed = config.availableToolNames;
  const scoped = availableScoped(expertSuite, allowed);
  const plan = planDeferral(
    scoped.tools,
    config.deferredToolGroups ?? [],
    config.deferredToolGroupRejections ?? [],
    {
      whitelisted: config.expert?.toolNames !== undefined || allowed !== undefined,
      systemPrompt: config.systemPrompt !== false,
    },
  );
  const deferral = createDeferralRuntime(plan.active);
  const loopSuite: ToolSuite = withLoadTool(scoped, deferral);
  const events = presentedEventSink(config.events, loopSuite.tools);
  const runtimeConfig: AgentConfig =
    events === config.events ? config : { ...config, ...(events === undefined ? {} : { events }) };
  const model = modelClientOf(run, runtimeConfig);
  const gate = approvalGateOf(run, config, loopSuite.tools);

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
      const demoted = await recordPrompt(run, config, suite.policy.mode, deferral);
      await recordRunModel(run, config);
      const fallbacks = await restoreExpansions(run.session.log, run.runId, deferral, [
        ...plan.fallbacks,
        ...demoted,
      ]);
      await recordRunTools(run, loopSuite, deferral, fallbacks);
      // **起跑前的那一刀**：各派生运行扩展的 `prepare`，做什么由贡献方自己决定，core 不认识任何一条。
      // 位置：记完这次用的模型之后、挂拦截器之前。
      // 失败时它自己收场已起跑的那几条再上抛（与 `settle` 成对）。
      await installed.prepare();
      /*
       * **从这里起到主循环接管收场之前**，任何抛错都要把已起跑的扩展收场（`abandon`），
       * 否则它们起跑时登记的东西永远等不到收场（`prepare` 与 `settle` 成对）。
       * 主循环一旦调过 `settle`，收场的责任就是它的，这里不再收第二遍。
       */
      let settling = false;
      const settle = (): Promise<void> => {
        settling = true;
        return installed.settle();
      };
      try {
        return await runWithInterceptors(options, settle);
      } catch (error: unknown) {
        if (settling) {
          throw error;
        }
        return await installed.abandon(error);
      }
    },
  });

  /** 挂上本次运行的拦截器跑主循环，跑完摘掉；`settle` 交给主循环在终态之前调。 */
  async function runWithInterceptors(
    options: AgentRunOptions,
    settle: () => Promise<void>,
  ): Promise<LoopRunResult> {
    /*
     * 拦截器随本次运行来去：注册在进程级总线上，跑完必须摘掉，
     * 否则一个跑几小时的宿主会攒下几千个指向已结束运行的收录器。
     *
     * **清单与顺序都不在这里**（`topos-pluggable-core` D6）：此前是一个数组字面量，
     * 于是加一个能力块就要改这一行，而"谁在链条外层"这件事只能靠读代码顺序推出来。
     * 现在由 `composition/interceptors.ts` 的注册表按显式 order 回答。
     */
    /*
     * **缓存基线跟着递下去**：这张表上唯一一条改写历史前部的拦截器（自动压缩）
     * 必须能承认自己动过前缀，否则守卫会把压缩之后的第一次模型调用当场打死。
     * 递的是 `model.cache`（只有 `rebase` 那一个动作），不是整个客户端——
     * 拦截器没有理由拿本次运行的客户端去发调用，那只会再污染一次同一个基线。
     */
    const detach = attachRunInterceptors({ run, config, cache: model.cache }, [
      ...installed.interceptors,
      ...(config.runInterceptors ?? []),
    ]);
    try {
      /*
       * **认领源在这里合成，不在宿主那边。**
       *
       * `createRunState` 里 `claim` 与 `input` 是二选一的，于是任何一条"等别人"的
       * 认领源都必须先把起始输入交出来——让每个宿主各拼一遍的话，忘拼的那个宿主的
       * 第一句话会安静地丢掉。装饰是从里往外套的，没有人贡献 `claim` 时这里逐字
       * 返回原来那一份（`installAgentExtensions` 的 `reduce` 初值就是它）。
       */
      return await runLoop(
        run,
        runtimeConfig,
        model,
        gate,
        loopSuite,
        {
          ...options,
          claim: installed.claim(options.claim ?? oneShotClaim(options.input ?? [])),
        },
        settle,
        deferral?.loopDeferral(loopSuite.tools),
      );
    } finally {
      // **终态前已把人等回来，此处只摘钩子**：见 `runAgentLoop` 的 settle 边界。
      detach();
    }
  }
}

function withLoadTool(suite: ToolSuite, deferral: DeferralRuntime | undefined): ToolSuite {
  if (deferral === undefined) {
    return suite;
  }
  return Object.freeze({ ...suite, tools: Object.freeze([...suite.tools, deferral.tool]) });
}

function finalizeAgentTools(
  tools: readonly Tool[],
  finalizers: readonly ToolFinalizer[],
): readonly Tool[] {
  const finalized = finalizers.reduce<readonly Tool[]>((current, finish) => finish(current), tools);
  const seen = new Set<string>();
  for (const tool of finalized) {
    if (seen.has(tool.name)) {
      throw new Error(`DUPLICATE_TOOL_NAME：最终工具表中重复注册 ${tool.name}`);
    }
    seen.add(tool.name);
  }
  return Object.freeze([...finalized]);
}

/** 在最终工具出口取交集；白名单补全与延迟加载均不能扩充本次运行的上限。 */
function availableScoped(suite: ToolSuite, names: readonly string[] | undefined): ToolSuite {
  if (names === undefined) {
    return suite;
  }
  return Object.freeze({
    ...suite,
    tools: Object.freeze(suite.tools.filter((tool) => names.includes(tool.name))),
  });
}

/** 按专家白名单裁最终工具表。没给白名单（父代理那一档）就原样返回。 */
function expertScoped(
  suite: ToolSuite,
  toolNames: readonly string[] | undefined,
  optionalToolNames: readonly string[] | undefined,
): ToolSuite {
  if (toolNames === undefined) {
    return suite;
  }
  const available = new Set(suite.tools.map((tool) => tool.name));
  const optional = (optionalToolNames ?? []).filter(
    (name) => available.has(name) && !toolNames.includes(name),
  );
  const allowed = [...toolNames, ...optional];
  return Object.freeze({
    ...suite,
    tools: instantiateExpertTools({ toolNames: allowed }, suite.tools),
  });
}

function runLoop(
  run: RunContext,
  config: AgentConfig,
  model: ModelClient,
  gate: ApprovalGate,
  suite: ToolSuite,
  options: AgentRunOptions,
  settle: () => Promise<void>,
  toolDeferral: LoopToolDeferral | undefined,
): Promise<LoopRunResult> {
  const fallback = config.kindOf ?? defaultToolKind;
  const declaredKinds = new Map(
    suite.tools.flatMap((tool) =>
      tool.kind === undefined ? [] : [[tool.name, tool.kind] as const],
    ),
  );
  return runAgentLoop({
    runId: run.runId,
    log: run.session.log,
    model,
    modelName: config.modelName,
    tools: suite.tools,
    toolContext: {
      ...suite.context,
      availableTools: suite.tools.map(({ name, referencedInputModalities }) => ({
        name,
        ...(referencedInputModalities === undefined ? {} : { referencedInputModalities }),
      })),
    },
    // 拦截点走进程级注册面：各类上下文注入将来挂在这里，不动主循环一行。
    bus: run.session.workspace.process.registry.events,
    gate,
    signal: run.signal,
    settle,
    ...(options.input === undefined ? {} : { input: options.input }),
    ...(options.claim === undefined ? {} : { claim: options.claim }),
    ...(config.events === undefined ? {} : { events: config.events }),
    ...(config.metadata === undefined ? {} : { metadata: config.metadata }),
    ...(config.maxTurns === undefined ? {} : { maxTurns: config.maxTurns }),
    budgetMs: config.budgetMs,
    ...(config.maxToolFailures === undefined ? {} : { maxToolFailures: config.maxToolFailures }),
    ...(config.maxRetryableFailures === undefined
      ? {}
      : { maxRetryableFailures: config.maxRetryableFailures }),
    ...(config.maxOutputTokens === undefined ? {} : { maxOutputTokens: config.maxOutputTokens }),
    contextWindowTokens: config.contextWindowTokens,
    ...(config.temperature === undefined ? {} : { temperature: config.temperature }),
    ...(config.topP === undefined ? {} : { topP: config.topP }),
    ...(config.thinking === undefined ? {} : { thinking: config.thinking }),
    ...(config.invariant === undefined ? {} : { invariant: config.invariant }),
    ...(config.inlineImageBudgetBytes === undefined
      ? {}
      : { inlineImageBudgetBytes: config.inlineImageBudgetBytes }),
    kindOf: (name) => declaredKinds.get(name) ?? fallback(name),
    ...(config.now === undefined ? {} : { now: config.now }),
    ...(toolDeferral === undefined ? {} : { toolDeferral }),
  });
}
