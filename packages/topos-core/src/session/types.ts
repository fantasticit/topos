/**
 * 会话事件与模型历史的类型。
 *
 * design §7：**会话日志是唯一的真相来源**，"模型可见即已记录"。由此得到本文件最重要的
 * 结构决策——会话事件分成两类，且这个分类是**类型层面的**，不是注释里的约定：
 *
 * - `ModelVisibleEvent`：会变成模型请求里的内容。每新增一种模型可见输入，
 *   就必须新增一个此类事件，并在 `derive.ts` 的投影里给出对应规则（漏写即编译失败）。
 * - `BookkeepingEvent`：只是记录在案的事实（会话开了、从哪派生的、发生过什么提示），
 *   不直接追加模型消息；core 收据可改变已记录工具正文的表示。日志里有、模型看不到允许；反过来不行。
 *
 * 之所以要这么分：不变量若只在运行时比对字符串，新增一种输入时最省事的做法永远是
 * "直接拼进请求"。把"模型可见"变成一个封闭的事件联合，绕过它就得先改类型，
 * 而改类型会立刻在投影表上留下缺口。
 */
import type { RunStatus, ToposError, Usage } from '../protocol/events.js';
import type { ApprovalDecision, ApprovalMatcher } from '../protocol/requests.js';
import type {
  ApprovalDecisionSource,
  ApprovalMode,
  ApprovalModeSource,
} from '../security/approval-policy.js';
import type { BlobLocator } from '../store/types.js';
import type {
  ModelProjectionV1,
  UiPresentationV1,
} from '../protocol/projection-materialization.js';
/*
 * **只取类型**。`tools/` 与本模块此前互相值引过（那条边随能力块外置一起没了）；
 * type-only 在编译后整条擦除，运行时不会再长出环。
 */
import type { ToolAttachmentRef, ToolErrorCode } from '../tools/types.js';

/*
 * **值 import，刻意如此**。注册表与 core 自带的七条投影规则在同一个模块里，
 * 于是"谁碰了会话类型，谁就已经把七条规则装好了"——分成两个文件的话，
 * `MODEL_VISIBLE_EVENT_TYPES` 会因为投影规则那个模块还没被加载而返回空表，
 * 而这种加载顺序地雷不会有任何东西报错。反向只有类型依赖，运行时没有这条边。
 */
import {
  CORE_MODEL_VISIBLE_KEYS,
  modelVisibleProjectorOf,
  projectionKeyOf,
} from './model-visible.js';
import type { PROVENANCE, REQUEST_SEAL } from './provenance.js';

/** 会话标识。会话层的概念，存储层只认 `StreamId`（见 `log.ts` 的映射）。 */
export type SessionId = string;

interface SessionEventBase {
  /** 事件发生时刻（epoch 毫秒）。缺省不代表未发生，只代表没记时间。 */
  readonly at?: number;
  /**
   * 事件所代表操作的真实端到端耗时。只有存在明确开始与结束边界的操作才写；
   * 瞬时事实与旧日志都缺省，消费者不得据相邻事件推算。
   */
  readonly durationMs?: number;
}

// ── 模型可见事件 ──────────────────────────────────────────────────────────

/**
 * 系统提示词的**装配结果**（design §9）。
 * 记的是最终文本而非各节来源，因为模型看到的就是这段文本；`sections` 与 `promptHash`
 * 只作归因线索。不落这条，重放时拿不到当时的提示词，一切归因都是假的。
 */
export interface SystemPromptEvent extends SessionEventBase {
  readonly type: 'system.prompt';
  readonly text: string;
  readonly promptHash?: string;
  readonly sections?: readonly string[];
}

/** 附件以不透明定位符进入历史，不带路径——路径是会变的，定位符不会。 */
export interface MessageAttachment {
  readonly locator: BlobLocator;
  readonly mediaType?: string;
}

export interface UserMessageEvent extends SessionEventBase {
  readonly type: 'user.message';
  /** 外部输入的稳定幂等标识；同一来源重放时保持不变。 */
  readonly inputId?: string;
  readonly text: string;
  readonly attachments?: readonly MessageAttachment[];
  /**
   * 这条输入来自哪一条协作收件箱消息。
   *
   * 它是持久化的消费回执，不是展示元数据：重启后据此区分“已读”与
   * “待读”，避免把同一条消息再次注入模型历史。
   *
   * **今天没有生产者，也没有消费者，但字段留着。** 写它的那一套（运行干预与多 Agent
   * 消息账本）已经整个撤掉，理由见 `openspec/changes/topos-rich-preview-and-agent-conversations`
   * 的「撤销」一节。留着是因为**协议只增不减**（v1 冻结那条裁决）：次版本 22 已经把
   * 这个字段公示出去，删掉它就等于让 22 那条说明变成一句谎话，而**盘上已经存在**
   * 带这个字段的日志——那些事件仍要按当初的语义读得出来。
   *
   * 因此这不是一处该被“清死代码”顺手删掉的残留。真要收回，路径是抬**主**版本。
   */
  readonly collaborationMessageId?: string;
  /**
   * 投递方式（协议次版本 15 起）。`steer` 即**插话**：这句话是在一轮运行进行中交上来的，
   * 由执行方在当前步骤结束后并进这一轮（而不是等这一轮结束再开新的一轮）。缺省即普通的
   * 一句。只影响展示与留痕，不影响模型投影——模型看到的仍是一条普通用户消息。
   */
  readonly delivery?: UserMessageDelivery;
}

/** 用户消息的投递方式。目前只有插话一种需要标出来，缺省即普通投递。 */
export type UserMessageDelivery = 'steer';

export interface ToolCallRecord {
  readonly callId: string;
  readonly name: string;
  readonly input?: unknown;
  /**
   * 模型吐出来的那段**解析不了的**入参原文。
   *
   * 有它即「这次调用的入参不是合法 JSON」，此时 `input` 必然缺省——一个解析不出来的
   * 入参没有任何合法取值，补个 `{}` 会让下游以为模型真的传了空对象。
   * 循环据它直接判定调用不合法、拒绝执行，并把原文摘录进回灌给模型的那条工具结果里
   * （见 `loop/pipeline.ts`）。**留原文是必须的**：模型只有看见自己被截在哪，
   * 才知道该重发什么。
   */
  readonly malformedInput?: string;
}

/**
 * 传输层的推理续传状态：**对 core 不透明**，只有产出它的传输层认识。
 *
 * 有的接口在不保存服务端会话（`store:false`）时，要求把上一步的推理项原样回传，否则每一步
 * 都从头推理。core 只负责落盘与带回，不解析 `items`；传输层只在 `wire` 与 `model` 都与本次
 * 请求一致时才回放——别的模型或别的线上形状解不开这份数据。
 */
export interface ReasoningReplay {
  /** 产出它的线上形状标识。 */
  readonly wire: string;
  /** 产出它的远端模型标识。 */
  readonly model: string;
  readonly items: readonly unknown[];
}

export interface AssistantMessageEvent extends SessionEventBase {
  readonly reasoning?: string;
  /** 协议次版本 12 起：推理续传状态。老端忽略即按不续传处理。 */
  readonly reasoningReplay?: ReasoningReplay;
  readonly type: 'assistant.message';
  /** 只调工具不说话是常态，故文本可缺省。 */
  readonly text?: string;
  readonly toolCalls?: readonly ToolCallRecord[];
}

/**
 * 工具结果。超大输出先经 `BlobStore` 溢出，这里只留进上下文的那部分。
 *
 * **溢出的定位符必须落在结构化字段里，不能只写在正文中。** 正文里那句
 * `locator=…` 是给模型看的；靠解析正文才能枚举出定位符的话，「本会话产生过哪些
 * 对象」这件事就依赖一段人类可读文案的措辞——改一次文案，回读的白名单当场失效，
 * 而且不会有任何东西报错。
 */
export interface ToolResultEvent extends SessionEventBase {
  readonly type: 'tool.result';
  readonly callId: string;
  readonly name: string;
  readonly output: string;
  readonly isError?: boolean;
  /**
   * 失败的**分类**，`isError` 为真时才有意义。
   *
   * `isError` 只说得出"错了"，而下一步完全取决于错在哪一类：`launch-failed` 与
   * `sandbox-unavailable` 的分类是 `never-ran`——**整轮必须终止**，重试无意义；
   * 而 `command-failed` 是命令真跑了并返回非零，模型该读着 stderr 继续干活。
   *
   * 不落这个字段的话，"这次失败属于哪一类"只能去解析 `output` 里那段人话——
   * 实测现场就是这样：日志里躺着「进程未能启动：spawn /usr/bin/env ENOENT」，
   * 而真正的分类 `launch-failed` 一个字都没有。改一次文案，所有归因当场失效。
   *
   * **缺省是允许的**：老日志里没有它，消费者据此报"认不出"而不是猜一个。
   */
  readonly code?: ToolErrorCode;
  /** 溢出时完整内容的定位符。未溢出时没有这个字段。 */
  readonly locator?: BlobLocator;
  /** 溢出时完整内容的字节数（UTF-8）。 */
  readonly bytes?: number;
  /** 工具结果产生的全部媒体或二进制定位符。 */
  readonly attachments?: readonly ToolAttachmentRef[];
  /** 将执行结果连接到审批摘要与中央安全审计。 */
  readonly approvalId?: string;
}

export type ModelVisibleEvent =
  SystemPromptEvent | UserMessageEvent | AssistantMessageEvent | ToolResultEvent;

// ── 记账事件 ──────────────────────────────────────────────────────────────

export interface SessionStartedEvent extends SessionEventBase {
  readonly type: 'session.started';
  readonly sessionId: SessionId;
  readonly cwd?: string;
}

/**
 * 这次运行用的是哪个模型。
 *
 * 模型名一直是进请求的，却从来没落进日志——重放时"当时用的是哪个模型"答不出来。
 * 用户可以配一排模型并逐个会话挑选之后，这个空洞会立刻变成真问题：同一段历史，
 * 用 A 跑和用 B 跑看不出区别，而账单与质量差异全在这上面。
 *
 * **记账事件，不进模型历史**：模型不需要知道自己叫什么。
 */
export interface RunModelEvent extends SessionEventBase {
  /** 运行开始时的来源身份；不含端点和凭据，旧记录缺席即未知。 */
  readonly source?: { readonly sourceKey: string; readonly sourceTitle: string };
  readonly thinking?: import('../protocol/thinking.js').ThinkingRequest;
  readonly type: 'run.model';
  readonly runId: string;
  /** 端点上的模型名，**与请求里那个一字不差**。记一个不同的比不记更糟。 */
  readonly model: string;
  /** 档案 id（`config.json` 里那条）。缺省表示这次不是从档案来的（环境变量直配）。 */
  readonly profileId?: string;
  /**
   * 这次运行的主模型输入模态（协议次版本 1）。含 `image` 即这次运行把历史里的图内联进
   * 请求；重放按它而不是按当前档案决定内联与否（`loop/inline-media.ts`）。缺省即纯文本。
   */
  readonly inputModalities?: readonly string[];
}

export interface RunToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: import('../tools/types.js').ToolInputSchema;
}

/**
 * 本次运行广告给模型的工具表；记账用，不投影进模型历史。
 *
 * 首条在第一个模型请求前写下。**同一 `runId` 可有多条**（协议次版本 2）：延迟加载展开后
 * 再记一条全量的，带 `expandedBy`，自下一步起生效。重建规则：某一步发出的工具表 =
 * 该步 `assistant.message` 之前最近的一条 `run.tools`（`observability/tool-table.ts`）。
 */
export interface RunToolsEvent extends SessionEventBase {
  readonly type: 'run.tools';
  readonly runId: string;
  readonly tools: readonly RunToolDefinition[];
  /** 触发这次展开的工具调用 `callId`。首条没有。 */
  readonly expandedBy?: string;
  /**
   * 本次运行退回常驻加载的延迟组与原因（只在首条上，同一会话同组同原因只记一次）。
   * 诊断用，不投影、不上屏。
   */
  readonly deferredFallbacks?: readonly {
    readonly key: string;
    readonly owner: string;
    readonly reason: string;
  }[];
}

/**
 * 一次运行**怎么收的场**，以及**烧了多少**。
 *
 * 与 `run.model` 配对，两条合起来才是一次运行的完整记账：一头记「用了谁」，
 * 一头记「花了多少、为什么停」。`run.model` 的理由是「重放时'当时用的是哪个模型'
 * 答不出来」，同一句话原样适用于这里——而它自己的注释已经写着「账单与质量差异
 * 全在这上面」，却只记了质量那一半。
 *
 * ## 为什么是新类型，而不是借 `session.notice`
 *
 * 轮次留痕立过一条相反的裁决（`loop/types.ts` 的 `TURN_NOTICE_CODES`）：借 notice
 * 承载，别为了记一条"这一轮开始了"去动 `src/session/`。**那条裁决没被推翻，它讲的
 * 是另一类东西**——过程痕迹借 notice 是对的，而这里是一次运行的固有事实。
 *
 * 技术上还有一条更硬的：notice 的字段是 `level / message / code`，**放不下结构化
 * 数字**。硬塞只有两条路，一条是把六个 token 数写进 `message` 让消费者解析文案
 * （那正是那条裁决自己明令避免的），另一条是给 notice 加一个万能 `data` 字段——
 * 后者会让 notice 变成谁都能往里塞的口袋，而"这个字段里会有什么"永远答不上来。
 *
 * 风险也比当年评估的低：记账事件由 `MODEL_VISIBLE` 登记表**自动排除**，
 * 新增一种时那张表一行都不用改，投影规则不受影响——模型永远看不到自己烧了多少。
 *
 * ## 失败的运行也要记
 *
 * 它一样烧了 token，不记等于账目对不上；而且失败那次的用量恰恰是排障最需要的
 * ——撞上上下文上限、模型反复重试，全体现在这个数字上。
 */
export interface RunSettledEvent extends SessionEventBase {
  readonly type: 'run.settled';
  /** 与同一次运行的 `run.model` **是同一个值**，两条据此配对。 */
  readonly runId: string;
  readonly status: RunStatus;
  readonly usage: Usage;
  /** 本次运行发起过几次模型请求。 */
  readonly steps: number;
  /**
   * 本次运行里**单次**模型请求的最大输入量：`inputTokens + cacheReadTokens +
   * cacheWriteTokens` 逐次取大。
   *
   * **`usage.inputTokens` 回答不了"一次请求有多大"**：它是全部 `steps` 次请求的总和，
   * 而每一步都把整段历史重发一遍——二十步、每步十万，总和就是两百万。拿总和去跟上下文
   * 窗口比，比的是"烧了多少"而不是"装了多少"，两者差一个步数的量级。
   *
   * 可选：协议 33 之前落盘的日志没有它，消费者**不许**拿总和冒充它。
   */
  readonly peakInputTokens?: number;
  /**
   * 失败的错误码，**不是文案**。归因据它分流。
   *
   * 仅 `status` 非 `ok` 时有意义，且**中止不算失败**——那一路由 `interruptedBy` 回答。
   */
  readonly errorCode?: string;
  /**
   * 协议次版本 15 起：失败的完整结构化错误（类别、出处、尝试次数）。重放据它恢复失败块，
   * 重启后失败那一轮仍说得出「发生了什么、下一步做什么」。老日志没有它，重放即不出失败块。
   */
  readonly error?: ToposError;
  /**
   * **谁掐的**。仅 `status === 'interrupted'` 时有意义，与 `run.finished` 的同名字段同源。
   *
   * 不给原因时**字段缺席**，不编一个：编出来的会被当成事实，而"不知道是谁掐的"
   * 本身就该如实说出口。
   */
  readonly interruptedBy?: string;
  /**
   * 这一轮不是主模型跑的，而是被某个插件按轮认领执行（协议 v2.11）：值为认领者插件标识。
   * 这样的一轮没有配对的 `run.model`，用量为 0、步数为 0，只有状态与墙钟可信；模型用量统计
   * 据此跳过它，而不是把它当成「来源未知」的模型运行。
   */
  readonly claimedBy?: string;
}

/** 派生标记：子日志的第一条，写明来源会话与派生位置。 */
export interface SessionForkedEvent extends SessionEventBase {
  readonly type: 'session.forked';
  readonly parentSessionId: SessionId;
  readonly parentSeq: number;
  readonly seedCount: number;
}

export interface SessionNoticeEvent extends SessionEventBase {
  readonly type: 'session.notice';
  readonly level: 'info' | 'warn';
  readonly message: string;
  readonly code?: string;
}

/** 一次审批请求的非敏感会话摘要；完整原始入参只进入中央安全审计。 */
export interface ApprovalRequestedEvent extends SessionEventBase {
  readonly type: 'approval.requested';
  readonly approvalId: string;
  readonly auditId: string;
  readonly callId: string;
  readonly toolName: string;
  readonly actionSummary: string;
  readonly mode: ApprovalMode;
  readonly modeSource: ApprovalModeSource;
}

/** 一次审批的最终裁决，以及可选的实际授权范围。 */
export interface ApprovalResolvedEvent extends SessionEventBase {
  readonly type: 'approval.resolved';
  readonly approvalId: string;
  readonly auditId: string;
  readonly decision: ApprovalDecision;
  readonly source: ApprovalDecisionSource;
  readonly candidateId?: string;
  readonly matchedRuleId?: string;
  readonly matchedRuleIds?: readonly string[];
  readonly actualScope?: ApprovalMatcher;
  readonly ruleScope?: 'user' | 'workspace' | 'session';
  /** 会话规则的补偿状态；缺省为启用，false 表示撤销同一 matchedRuleId。 */
  readonly ruleActive?: boolean;
}

// ── 扩展事件的信封 ────────────────────────────────────────────────────────

/**
 * 能力块登记的会话事件。**core 不解释它，只搬运**（`topos-pluggable-core` D1/D4）。
 *
 * ## 为什么是信封，而不是把 `type` 开放成 `string`
 *
 * `SessionEvent` 是个判别联合。往里塞一支 `type: string` 会让**全仓每一处
 * `event.type === '…'` 的收窄当场失效**——那不是"把类型开放"，那是把类型面拆掉。
 * 信封只加一支字面量判别支：core 的收窄一处都不受影响，而 core 从此**不必再为
 * 任何一个能力块改这个联合**——这正是本次改造的验收点。
 *
 * ## 代价，写死在这里
 *
 * core 不解释 = core 也**无法机检**这种事件的「模型可见即已记录」。D3 的那条契约
 * 用例是能力块自己的责任。core 能保证的只有一件事：没有登记投影规则的扩展事件
 * **进不了模型历史**（`session/model-visible.ts`），于是"模型看得到、日志里没有"
 * 这个方向仍然堵死；漏的是另一个方向——"日志里有、但那段包裹文本是投影时拼的"。
 *
 * 形态与协议层的 `$unknown` 逃生舱刻意一致（`protocol/codec.ts:171-186`）：
 * **线上不认识的事件**与**日志里不认识的事件**是同一件事的两侧。
 */
export interface ExtensionEvent extends SessionEventBase {
  readonly type: 'extension';
  /** 扩展自己的事件类型，形如 `<pluginId>.<name>`。它就是投影键。 */
  readonly extType: string;
  /** 载荷。字段由扩展自己定义，core 一个都不认识。 */
  readonly payload: Readonly<Record<string, unknown>>;
  /** 新事件可内联封存判定；冻结旧事件由独立 receipt 绑定。 */
  readonly modelProjection?: ModelProjectionV1;
  readonly uiPresentation?: UiPresentationV1;
  /**
   * 作证（U11，design §23.10）：本事件为这条**由本会话派生**的会话作证——那条派生会话的
   * 用量算进本会话这一段运行。写入时校验：必须是派生会话格式，且父会话就是本会话。
   */
  readonly derivedSessionId?: SessionId;
  /**
   * 计量（G5）：本事件计一次 `key`，可带一个分组标签（例如「派了哪位」）。键由 owner 在
   * manifest `declares.metrics` 里登记标题；平台只计数，不解释键与标签。写入时校验形状。
   */
  readonly metric?: ExtensionMetric;
}

/** 扩展事件携带的一次计量。 */
export interface ExtensionMetric {
  /** `[a-z][a-z0-9-]{0,31}`，在 owner 内唯一。 */
  readonly key: string;
  /** 分组标签：非空、至多 120 字。 */
  readonly label?: string;
}

export type BookkeepingEvent =
  | import('./tool-output-receipts.js').ToolOutputReceiptsEvent
  | import('./view-types.js').ViewCommitEvent
  | SessionStartedEvent
  | RunModelEvent
  | RunToolsEvent
  | RunSettledEvent
  | SessionForkedEvent
  | SessionNoticeEvent
  | ApprovalRequestedEvent
  | ApprovalResolvedEvent;

export type SessionEvent = ModelVisibleEvent | BookkeepingEvent | ExtensionEvent;
export type ModelVisibleEventType = ModelVisibleEvent['type'];
export type SessionEventType = SessionEvent['type'];

/**
 * 模型可见事件类型的登记表，**现在由投影器注册表回答**（`session/model-visible.ts`）。
 *
 * 此前这里是一张 `Record<ModelVisibleEventType, true>`：漏登记一种类型就编译不过。
 * 那张表与"能力块自带事件类型"直接对立，于是裁决改成**注册的是投影器本身**——
 * 没有投影规则的类型根本进不来。少掉的编译期提醒由一条静态扫描的跳闸用例补上
 * （`test/session/model-visible.test.ts`）。
 *
 * **它是 core 自带那七种的快照，不是活的全集**：取值在 core 注册完自己那七条之后
 * 立刻定下（`CORE_MODEL_VISIBLE_KEYS`），此后能力块登记的键不会出现在这里。
 * 要问"此刻哪些事件是模型可见的"，问 `modelVisibleKeys()`。两者刻意分开——
 * 这个常量的用途一直是"core 的类型面有哪几种"，而那是个静态问题。
 */
export const MODEL_VISIBLE_EVENT_TYPES =
  CORE_MODEL_VISIBLE_KEYS as readonly ModelVisibleEventType[];

/**
 * 这条事件会不会进模型历史。
 *
 * **不再是类型谓词**：扩展事件的模型可见性由注册表在运行期回答，类型面上答不出来。
 * 收窄的活由 `derive.ts` 交给各自的投影器——那里本来就知道自己吃的是哪种事件。
 */
export function isModelVisible(event: SessionEvent): boolean {
  return modelVisibleProjectorOf(projectionKeyOf(event)) !== undefined;
}

// ── 模型历史 ──────────────────────────────────────────────────────────────

export const MODEL_ROLES = ['system', 'user', 'assistant', 'tool'] as const;
export type ModelRole = (typeof MODEL_ROLES)[number];

export interface TextBlock {
  readonly kind: 'text';
  readonly text: string;
}

export interface BlobBlock {
  readonly kind: 'blob';
  readonly locator: BlobLocator;
  readonly mediaType?: string;
}

export interface ToolUseBlock {
  readonly kind: 'tool_use';
  readonly callId: string;
  readonly name: string;
  readonly input?: unknown;
}

export interface ToolResultBlock {
  readonly kind: 'tool_result';
  readonly callId: string;
  readonly output: string;
  readonly isError?: boolean;
}

export type ModelContentBlock =
  | TextBlock
  | BlobBlock
  | ToolUseBlock
  | ToolResultBlock
  | { readonly kind: 'reasoning'; readonly text: string; readonly replay?: ReasoningReplay };

/** 消息的出身：它由哪个会话的哪条日志记录、哪种事件派生而来。 */
export interface MessageOrigin {
  readonly sessionId: SessionId;
  readonly seq: number;
  /** 派生自哪种事件：core 自带的事件是它的 `type`，扩展事件是它的 `extType`。 */
  readonly sourceType: string;
  /** 派生时算出的内容摘要，供排障与遥测阅读；校验以现算的为准。 */
  readonly digest: string;
}

/**
 * 一条模型历史消息。
 *
 * `origin` 可读，`[PROVENANCE]` 不可写——前者给人看，后者是防伪。包外拿不到那个符号，
 * 因此造不出满足本类型的对象；强转过来的对象则会在运行时的身份校验里现形
 * （机制详见 `provenance.ts`）。
 */
export interface ModelMessage {
  readonly role: ModelRole;
  readonly content: readonly ModelContentBlock[];
  readonly origin: MessageOrigin;
  readonly [PROVENANCE]: true;
}

/**
 * 一次模型请求的内容面。
 *
 * 只能由 `createModelRequestAssembler().assemble()` 产出，且产出前已跑过不变量校验。
 * 模型参数（温度、工具表等）不在这里——本类型只管"模型将看到什么"。
 */
export interface ModelRequest {
  readonly sessionId: SessionId;
  readonly messages: readonly ModelMessage[];
  /** 投影截止到的日志序号。请求与日志位置由它对齐。 */
  readonly throughSeq: number;
  readonly [REQUEST_SEAL]: true;
}

export const INVARIANT_MODES = ['strict', 'lenient'] as const;
/** `strict` 抛错（开发/CI），`lenient` 降级为告警 + 遥测标记（生产）。 */
export type InvariantMode = (typeof INVARIANT_MODES)[number];

export const INVARIANT_VIOLATION_CODES = [
  /** 请求对象不是装配器产出的。 */
  'request.unsealed',
  /** 请求声明的会话与拿来比对的投影不是同一个会话。 */
  'request.session-mismatch',
  /** 消息不是投影函数盖过戳的（手搓、强转或拷贝）。 */
  'message.unminted',
  /** 消息带的是别的会话的戳。 */
  'message.foreign-session',
  /** 戳是真的，但日志里已经找不到对应内容（日志被截断，或消息被改动）。 */
  'message.not-in-log',
] as const;
export type InvariantViolationCode = (typeof INVARIANT_VIOLATION_CODES)[number];

export interface InvariantViolation {
  readonly code: InvariantViolationCode;
  /** 违规内容在 `request.messages` 里的下标；请求级违规为 -1。 */
  readonly index: number;
  readonly role?: ModelRole;
  readonly seq?: number;
  /** 内容摘录，供人一眼认出是哪一段。 */
  readonly excerpt: string;
}

export interface InvariantReport {
  readonly sessionId: SessionId;
  readonly violations: readonly InvariantViolation[];
  /** span 属性（design §13 的 `topos.*` 自加约定）。 */
  readonly telemetry: Readonly<Record<string, string | number>>;
}
