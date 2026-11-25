/**
 * `@topos/core/extension` —— **能力块往 core 里挂东西的唯一入口**。
 *
 * 这是 `topos-pluggable-core` 那一组注册表的公开面。它与主入口 `@topos/core` 分开，
 * 有两条理由，两条都不是审美：
 *
 *  1. **主入口是消费者面，这里是扩展作者面。** 消费者要的是"装配一次运行"
 *     （`createAgent`）；扩展作者要的是"往运行里挂一条规则"。两者混在一起，
 *     判据就没了——而 proposal 明写着判据是 core 的公开导出面：
 *     **拆完 `index.ts` 该变小，为了让扩展能用而变大就是失败**。
 *  2. **`src/index.ts` 顶在 500 行硬上限上。** 把扩展面塞进去要么撑破门禁，
 *     要么逼人给它开一条豁免——而豁免是单向棘轮，开了就不该再开。
 *
 * ## 这不是绕开组合根的路
 *
 * 注册进来的东西拿到的一律是**已经装配好的**上下文（`RunContext` / `AgentConfig` /
 * 已落盘的事件），扩展自己造不出任何接缝。design §4.1 那两道闸一个字没动：
 * 组合根仍是唯一具体化接缝的地方，运行时入口仍然不导出任何具体实现的工厂
 * （`test/composition/seam-construction.test.ts`）。
 *
 * ## 四类可注册的东西，以及各自的代价
 *
 * | 注册什么 | 入口 | 代价 |
 * |---|---|---|
 * | 模型可见事件 + 投影器 | `registerModelVisibleEvent` | core 不解释扩展事件，**无法机检**它的「模型可见即已记录」 |
 * | 运行拦截器 | `registerRunInterceptor` | 顺序由显式 `order` 定，冲突要人来裁 |
 * | 条目执行体 | `createWorkExecutorRegistry().register` | 漏注册会让项停在进行中（有停摆出口报警） |
 * | 提示词节 | `createPromptRegistry().register` | order 区间受限，插不到安全约束节之前 |
 *
 * **工具与派生运行不在这张表里**：它们走 `AgentConfig` 的
 * `extraTools` / `toolExtensions` / `agentExtensions`，由组合根显式递进去。
 * 那不是遗漏——两者贡献的工具都要受专家白名单裁剪（`composition/agent.ts` 的
 * `expertScoped`），而白名单是**按运行**的；做成全局注册表就等于让"这次运行有哪些
 * 工具"从配置里答不出来。本入口只转出写它们要用的**类型**。
 *
 * **提示词变量同理**：它经 `promptContext.vars` 递进去，与标志走同一条路、
 * 同一道重名闸（`composition/prompt-vars.ts`）。
 */

/*
 * 模型可见事件与它的投影规则（D1/D2/D3）。
 *
 * **`PROVENANCE` 不在这里，也不在任何地方**：投影器交出的是纯数据 `Projection`，
 * 印章由 core 在调用之后盖。扩展因此永远造不出一条合法的 `ModelMessage`。
 */
export type { ExtensionEvent, ExtensionMetric } from '../session/types.js';
export { EXTENSION_METRIC_KEY_PATTERN } from '../session/sealed-facts.js';

/**
 * 从一次派生运行自己的日志里取**最后一段助手文本**当作它的结论。
 *
 * 派生运行与组内成员各要一份，而两份必然漂移：一方哪天改成"取最后两段"或"跳过工具调用
 * 之后的那段"，另一方不会跟，于是同一个概念在两条路上给出不同的答案，且没有任何地方
 * 会红。两块外置之后它们分属两个包，这条漂移风险只增不减——**因此实现留在 core，
 * 只此一处**，两个包都从这里引。
 */
export { lastAssistantText } from '../composition/conclusion.js';
export type { ModelVisibleProjector, Projection } from '../session/model-visible.js';
export {
  MODEL_VISIBLE_DUPLICATE_CODE,
  ModelVisibleRegistryError,
  /**
   * D3 的可执行判据。**扩展包要拿它给自己的投影器写一条契约用例**——core 不解释
   * 扩展事件，也就机检不了它们，这条纪律只能由扩展自己守；至少让大家守的是同一份
   * 判据，而不是各抄一遍然后慢慢分叉。
   */
  fabricatedStrings,
  /**
   * D3 判据的**运行期强制**：插件运行时登记插件投影器时套上它，拼接即按次降级，
   * 并经回调把「谁的哪种事件被丢弃」交给宿主的诊断出口。
   */
  guardModelVisibleProjector,
  modelVisibleKeys,
  modelVisibleProjectorOf,
  projectionKeyOf,
  registerModelVisibleEvent,
  type FabricatedProjectionNotice,
  type GuardedModelVisibleProjector,
} from '../session/model-visible.js';

/**
 * **拦截器里发起一次模型调用**的唯一入口。
 *
 * 自动压缩要在 `agent.pre-step` 里**同步跑完一次模型调用**（生成摘要），因此它必须
 * 拿得到一个 `ModelClient`。而 `createModelClient` 刻意不在任何入口转出——"组合根的
 * 存在就是为了装配它"。转出的是**组合根那一份装配**本身：它吃已经装好的 `RunContext`
 * 与 `AgentConfig`，端点仍然只能来自 `model.transport` 接缝或本次装配显式给的那个，
 * 没有端点就在装配处拒绝。**扩展因此绕不开接缝**，只是不必再自己拼一份客户端。
 *
 * 用法上有一处必须照抄：摘要那次调用要 `{ ...config, cache: false }`。缓存装配器会为
 * 一条会话钉一个前缀基线，而每次压缩发出的前缀都不一样（历史本来就在变）——复用主
 * 对话那个客户端的话，同一次运行里的**第二次**压缩必然撞上"缓存前缀被改写"的守卫而失败。
 */
export { modelClientOf } from '../composition/model-client.js';

/**
 * **派生运行的注册点**：`createAgent` 那一层唯一的扩展面（TaskList #12）。
 *
 * 写一条它要的三个类型全在这里。为什么它不能并进上面任何一个既有口子，论证写在
 * `composition/agent-extensions.ts` 的文件头——一句话：**一次安装要同时交出工具与
 * 钩子，而工具贡献在 suite 存在之前求值、拦截器在工具表定型之后求值，两边都站不到
 * 那个点上。**
 *
 * 注册动作本身走 `AgentConfig.agentExtensions`（配置字段，不是全局表），理由见上面
 * 那段：贡献的工具要受**按运行**的专家白名单裁剪。
 */
export type {
  AgentExtension,
  AgentExtensionContext,
  AgentInstallation,
} from '../composition/agent-extensions.js';

/**
 * 一次运行的拦截器与它的显式 order（D6）。
 *
 * `PLUGIN_INTERCEPTOR_ORDER_RANGE` 一并转出，理由与 `RUN_INTERCEPTOR_ORDERS` 同源：
 * 那张公示表回答"随 core 一起发的那几块坐哪"，这个区间回答"我该坐在哪之后"。
 * 不转出的结果不是"插件坐不下"，是**每个插件自己抄一个 100 上去**——那个数字一旦
 * 改动，抄过的那些不会跟，且没有任何一处会报错（运行级拦截器那条进场通道
 * `seatedInterceptors` 压根不做区间校验，抄错了连一次拒绝都收不到）。
 */
export type { RunInterceptor, RunInterceptorContext } from '../composition/interceptors.js';
export {
  PLUGIN_INTERCEPTOR_ORDER_RANGE,
  RUN_INTERCEPTOR_ORDERS,
  attachRunInterceptors,
  registerRunInterceptor,
  runInterceptors,
} from '../composition/interceptors.js';

/*
 * **条目执行体不在这里了。** `WorkExecutorRegistry` / `dispatchKeyOf` /
 * `ExtensionAssignee` 随领域能力整块搬给了它的 owner——D5 开放的那个键空间
 * 本来就属于条目那一块，留在 core 的扩展面上等于让 core 认识一个它不再拥有的概念。
 * 要注册一种执行者的执行体，从那个包引 `createWorkExecutorRegistry`。
 */

/**
 * 扩展事件的线上类型判据（D4）。承载它的是既有的 `$unknown` 逃生舱，协议不抬次版本。
 * 拼接出口 `extensionEventType` 不再转出：插件经 `extensionDisplayEvent` 等 U1 原语造事件，
 * 撞名闸由原语在 core 内部调用（D1 裁决）。
 */
export { isExtensionEventType } from '../protocol/events.js';

/** 扩展事件的重放展示载荷必须由扩展显式最小化，观察层不默认透传私有正文。 */
export type { ExtensionReplayPayloadProjector } from './replay-payload.js';
export { extensionReplayPayloadOf, registerExtensionReplayPayload } from './replay-payload.js';

/**
 * **插件自己决定它在转录里长什么样**（`topos-plugin-surface` D1 的 L0 层）。
 *
 * `extensionDisplayEvent` 造一条带呈现描述的 agent 事件，发出去即可——界面认不认识
 * 这个插件都画得出来。**发是组合根递进来的那个 `AgentEventSink` 的事**
 * （`ToolSuiteConfig.events` / `AgentConfig.events`），这里只造事件。
 *
 * 三条要点，写在这里免得每个插件作者各踩一遍：
 *
 *  1. **`display` 不是模型可见的**。它只进帧流，不进模型请求，不登记投影器，
 *     也不写会话日志——「模型可见即已记录」是单向的，对它一无要求。代价是重放
 *     历史会话时看不见这些卡片，与能力块那些跑完就散的 agent 帧今天的处境相同。
 *  2. **协议不抬次版本**。走的是 `codec.ts` 早就有的 `$unknown` 逃生舱，
 *     一个字都没加。
 *  3. **给一句 `message`**。读不出描述的对端（命令行、更老的界面）退回那一行，
 *     这是明确的降级；不给的话它退到摆出你的线上类型名。
 */
export type {
  DerivedSessionBlock,
  DisplayBlock,
  DisplayChip,
  DisplayField,
  DisplayFile,
  DisplayFileStatus,
  DisplayInstance,
  DisplayItem,
  DisplayMark,
  DisplayPlacement,
  DisplayTag,
  ExtensionActivity,
  ExtensionDisplay,
} from '../protocol/presentation.js';
export {
  DISPLAY_FILE_STATUSES,
  DISPLAY_INSTANCE_PAYLOAD_LIMIT,
  DISPLAY_MARKS,
  DISPLAY_PLACEMENTS,
  PRESENTATION_FIELD,
  extensionDisplayEvent,
} from '../protocol/presentation.js';

/**
 * **写一个工具要用的三个碎件**，以及溢出预览。
 *
 * 它们此前是 `tools/types.ts` 与 `store/spill.ts` 的包内符号，因为内置工具全在包里。
 * 能力块搬出去之后，**每一个贡献工具的包都要用到同一组东西**：`fieldOf` / `stringField`
 * 从 `unknown` 入参里取字段（模型给的入参永远是 `unknown`），`toolFailure` 造一条带
 * **结构化错误码**的失败结果——而错误码表 `ToolErrorCode` 是 core 的，各包自己拼一个
 * 形状相同的对象就等于让"失败该怎么分类"多出几份会漂移的答案。
 *
 * **刻意放在扩展入口而不是主入口**：主入口是消费者面（装配一次运行），这四个是
 * 扩展作者面；而且主入口顶在 500 行上限上，判据又正是"拆完它该变小"。
 *
 * 如实说的别扭：`Tool` / `ToolResult` / `ToolInputSchema` 这几个**类型**仍然只在主入口
 * 转出，于是一个写工具的包要同时引两个入口。合并到任一边都更糟——搬进扩展入口会让
 * 宿主注册自己的工具也得引扩展面，而那面的语义是"往运行时里挂规则"。
 */
export { previewOf, truncatedHeadOf } from '../store/spill.js';
export { fieldOf, stringField, toolFailure } from '../tools/types.js';
/** 外部内容的固定前缀（`tools/untrusted-content.ts`）：全仓只有这一处说法。 */
export { untrustedContentNote } from '../tools/untrusted-content.js';

/**
 * **原子写**，以及**专家配置的序列化**。两样都是被外置块逼出来的，理由同一条。
 *
 * `writeFileAtomic` 是全仓唯一那一份"写盘不许写到一半"的实现（`store/local/`）。
 * 插件自己落盘的配置来源随插件外置了，而它的 `save` 必须原子写。不转出的结果不是"它写不了"，是**它自己再写一份**——
 * 于是"怎么才算写安全了"有了两个答案，而两个答案迟早不一样。
 *
 * `serializeExpertConfig` 此前刻意不转出，理由写在 `expert/index.ts` 上：
 * 「写配置这件事只有一个消费者」。
 * **那个消费者现在不在包内了**（新建专家的工具随管理面搬去了插件），于是那条
 * 理由的前提消失。转出它的代价与当初评估的一致——多一条"绕过工具直接写配置"的路径；
 * 而闸（不覆盖已有专家、白名单只能收窄）本来就在工具那一侧，跟着工具一起走了。
 * 放在**扩展作者面**而不是主入口，是为了让这条代价至少只对写插件的人可见。
 */
export { writeFileAtomic } from '../store/local/atomic-write.js';
export { serializeExpertConfig } from '../expert/serialize.js';

/**
 * **审批闸门的工厂**。它此前刻意不转出（"组合根的存在就是为了装配它"），
 * 而这条理由被产物的导出那条路推翻了一半——如实记：
 *
 * `exportArtifact`（把产物写到工作区**之外**）是全仓唯一一处**自带边界判定**的动作。
 * 「哪些路径算越界」通常是部署方的事（design D7：库不自带默认边界表），但工作区根
 * 是核心自己定义的东西，把这次判定外包出去等于允许某个部署因为忘了登记一条规则，
 * 而让"导出到任意路径"变成不需要过问的操作。于是那个函数**自带判定、借用机器**：
 * 超时判拒、通道故障判拒、参数冻结、四态区分一行都不重写，只把"这次越没越界"
 * 这一个答案喂进去。
 *
 * 不转出的结果不是"它做不到"，是**它自己再写一份四态机器**——于是"一次批准到底
 * 算不算数"有了两个答案，而两个答案迟早不一样。这与 `writeFileAtomic` 是同一条判据。
 *
 * **闸门造不出任何接缝**：它收的是部署方的 `PermissionResponder` 与一个纯谓词，
 * 一个字节都落不了盘。`TimeoutSeam` 一并转出只为让调用方能在用例里确定复现超时。
 */
export type { TimeoutSeam } from '../security/deadline.js';
export { createApprovalGate } from '../security/approval.js';

/**
 * 遮蔽边界：日志里最后一次 `replace` 投影到的序号。
 *
 * 做**幂等注入**的能力块都要问这一句（"我上次注入的那行现在还看得见吗"）。
 * 它必须由 core 回答：判据是投影形态 `replace`，那是 core 自己的东西，
 * 而"谁遮蔽的、那个事件叫什么"是另一个能力块的私事——问的人不该知道。
 */
export { maskBoundaryOf } from '../session/derive.js';

/** 提示词节：order 区间的约束一个字未改，插件仍然插不到安全约束节之前。 */
export type { OrderRange, PromptSection, SectionOrigin } from '../prompt/section.js';
export {
  CORE_ORDER_RANGE,
  PLUGIN_ORDER_RANGE,
  SAFETY_SECTION_ORDER,
  assertOrderAllowed,
  createPromptRegistry,
} from '../prompt/section.js';

export { TOOLS_OUTPUT_POLICY, fitsToolOutput } from '../loop/tool-output.js';
export type { ToolOutputPolicy } from '../loop/tool-output.js';
export type { ToolOutputBudget } from '../tools/types.js';

export { replaceHistoricalToolOutputs } from '../session/replace-tool-outputs.js';
export type {
  ReplaceToolOutputsOptions,
  ToolOutputReplacement,
} from '../session/replace-tool-outputs.js';
export type {
  ToolOutputReceipt,
  ToolOutputReceiptsEvent,
} from '../session/tool-output-receipts.js';

export { sourceHistoryOf, visibilityOf, isFullyVisible } from '../session/visibility.js';
export { currentInteractionStart, sourceRefOf, ViewCommitError } from '../session/view-commit.js';
export type {
  SourceRef,
  SourceVisibility,
  ViewEdit,
  ViewCommitEvent,
  SourceArchive,
  HistoricalSummary,
} from '../session/view-types.js';

export { sourceSnapshotsOf } from '../session/source-snapshots.js';
export type { SourceSnapshot } from '../session/source-snapshots.js';

export { matchesAudience as matchesContextAudience } from '../session/source-projection.js';

export {
  ASCII_CHARS_PER_TOKEN,
  TOKENS_PER_WIDE_CHAR,
  MESSAGE_OVERHEAD_TOKENS,
  IMAGE_BLOCK_TOKENS,
  estimateContextTokens,
  estimateValueTokens,
} from '../model/context-tokens.js';
export type { EstimatableMessage, TokenEstimate } from '../model/context-tokens.js';
export {
  foldHistoricalUsers,
  foldHistoricalSegments,
  commitViewEdits,
} from '../session/fold-history.js';
export type { HistoryFoldOptions, HistoryFoldResult } from '../session/fold-history.js';
export { userReceiptOf, segmentReceiptOf } from '../session/source-receipts.js';
export { AGENT_PREPARE_CONTEXT } from '../loop/context-preparation.js';
export type { ContextPreparationPayload } from '../loop/context-preparation.js';
export { recoverUnavailableViews } from '../session/recover-views.js';
export { protectedSourceSeqs } from '../session/protected-sources.js';
export { searchableSnapshotsOf } from '../session/source-snapshots.js';
export { segmentGroups } from '../session/fold-history.js';
export { legacyViewBarrierOf } from '../session/source-projection.js';
export { viewAudienceForSources } from '../session/source-snapshots.js';
