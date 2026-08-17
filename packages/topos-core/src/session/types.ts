/**
 * 会话事件与模型历史的类型。
 *
 * design §7：**会话日志是唯一的真相来源**，"模型可见即已记录"。由此得到本文件最重要的
 * 结构决策——会话事件分成两类，且这个分类是**类型层面的**，不是注释里的约定：
 *
 * - `ModelVisibleEvent`：会变成模型请求里的内容。每新增一种模型可见输入，
 *   就必须新增一个此类事件，并在 `derive.ts` 的投影里给出对应规则（漏写即编译失败）。
 * - `BookkeepingEvent`：只是记录在案的事实（会话开了、从哪派生的、发生过什么提示），
 *   永远不进模型请求。日志里有、模型看不到是允许的；反过来不行。
 *
 * 之所以要这么分：不变量若只在运行时比对字符串，新增一种输入时最省事的做法永远是
 * "直接拼进请求"。把"模型可见"变成一个封闭的事件联合，绕过它就得先改类型，
 * 而改类型会立刻在投影表上留下缺口。
 */
import type { BlobLocator } from '../store/types.js';

import type { PROVENANCE, REQUEST_SEAL } from './provenance.js';

/** 会话标识。会话层的概念，存储层只认 `StreamId`（见 `log.ts` 的映射）。 */
export type SessionId = string;

interface SessionEventBase {
  /** 事件发生时刻（epoch 毫秒）。缺省不代表未发生，只代表没记时间。 */
  readonly at?: number;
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
  readonly text: string;
  readonly attachments?: readonly MessageAttachment[];
}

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

export interface AssistantMessageEvent extends SessionEventBase {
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
  /** 溢出时完整内容的定位符。未溢出时没有这个字段。 */
  readonly locator?: BlobLocator;
  /** 溢出时完整内容的字节数（UTF-8）。 */
  readonly bytes?: number;
}

/**
 * 记忆的作用域。**四级**：运行 / 会话 / 工作区 / 用户。
 *
 * `run` 是 P8 补上的第四级——P1 只留了三级，而 spec 与 design §12 一直说的是四级。
 * 两个独立实施者各自撞到同一处后补齐：少了它，`memory.injected` 表达不出运行级注入，
 * 而"这条记忆活到什么时候"就只能靠调用方自己记着。
 *
 * 寿命分两档：`user` / `workspace` 落盘长期存活且**只由显式写入产生**；
 * `session` / `run` 只活在对应作用域的生命周期里——它们的生存期就是那个作用域本身。
 */
export const MEMORY_SCOPES = ['run', 'session', 'workspace', 'user'] as const;
export type MemoryScope = (typeof MEMORY_SCOPES)[number];

/** 记忆注入。注入什么就记什么——记忆是日志的投影，不是日志之外的旁路。 */
export interface MemoryInjectedEvent extends SessionEventBase {
  readonly type: 'memory.injected';
  readonly scope: MemoryScope;
  readonly text: string;
  readonly source?: string;
}

/** 工作项注入（todo 提醒等）。 */
export interface WorkInjectedEvent extends SessionEventBase {
  readonly type: 'work.injected';
  readonly text: string;
  readonly workIds?: readonly string[];
}

/**
 * 压缩摘要。它**顶掉** `replacesThroughSeq` 及之前派生出的全部消息，
 * 因此压缩同样只是投影规则的一部分，而不是"另存一份被裁剪的历史"。
 */
export interface CompactionSummaryEvent extends SessionEventBase {
  readonly type: 'compaction.summary';
  readonly summary: string;
  readonly replacesThroughSeq: number;
}

/**
 * 子代理的报告。
 *
 * **专用事件而不是骑在 `work.injected` 上**，三条理由：
 *
 *  1. design §7 的推论就是「新增一种模型可见输入 = 新增一个会话事件」——骑在别的
 *     事件上省下的是一次类型改动，付出的是"这条记录到底是什么"从此要靠猜；
 *  2. 工作项视图的幂等指纹取自"最近一条仍然可见的 `work.injected` 正文"，报告混进去
 *     会顶替它，让下一步的工作项视图白白重发一遍；
 *  3. 溢出的定位符需要**结构化落点**（与 `ToolResultEvent` 同一条规矩）——写在正文里
 *     的定位符，枚举时只能靠解析文案。
 *
 * `text` 是进模型上下文的**全文**（含包裹说明）：投影只做搬运，不拼任何东西。
 */
export interface SubagentReportEvent extends SessionEventBase {
  readonly type: 'subagent.report';
  readonly text: string;
  readonly subagentId: string;
  readonly status: 'completed' | 'failed' | 'interrupted';
  /** 完整产出的定位符（发生过溢出时）。 */
  readonly locator?: BlobLocator;
}

export type ModelVisibleEvent =
  | SystemPromptEvent
  | UserMessageEvent
  | AssistantMessageEvent
  | ToolResultEvent
  | MemoryInjectedEvent
  | WorkInjectedEvent
  | CompactionSummaryEvent
  | SubagentReportEvent;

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
  readonly type: 'run.model';
  readonly runId: string;
  /** 端点上的模型名，**与请求里那个一字不差**。记一个不同的比不记更糟。 */
  readonly model: string;
  /** 档案 id（`config.json` 里那条）。缺省表示这次不是从档案来的（环境变量直配）。 */
  readonly profileId?: string;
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

/**
 * 压缩的**开始标记**（锁的前半）。
 *
 * 锁以日志记录表达，而不是进程内的一把互斥量：进程内的锁随进程一起消失，
 * 崩在压缩中间的运行事后没有任何痕迹可查——日志里会留下一条摘要，却无从判断
 * 那次压缩到底做完了没有。写进日志之后，「未闭合的开始标记」本身就是证据。
 *
 * `lifecycleId` 是**发起方的运行时生命周期标识**（一次进程/运行时实例一个）。
 * 它回答的是「这把锁还有主吗」：同一生命周期的未闭合锁意味着压缩正在进行（或刚在
 * 本进程内写失败），别人不许插队也不许替它宣布结束；来自别的生命周期的未闭合锁则
 * 永远不会有人来闭合它，那是孤儿锁，须被显式回收（见 `context/lock.ts`）。
 *
 * `instruction` 是生成摘要时发给模型的那段指令原文。留它是为了让那次调用的输入
 * **可从日志逐字重建**——调用的另一半（被遮蔽区间的投影）本来就在日志里。
 */
export interface CompactionStartedEvent extends SessionEventBase {
  readonly type: 'compaction.started';
  readonly compactionId: string;
  readonly lifecycleId: string;
  /** 调用方给出的候选遮蔽序号。与 `throughSeq` 不同即说明边界被推移过。 */
  readonly candidateSeq: number;
  /** 实际遮蔽到的日志序号（已按工具调用与结果的配对推移）。 */
  readonly throughSeq: number;
  readonly instruction: string;
}

/**
 * 一次压缩的收场。
 *
 * - `completed`：摘要已落盘，遮蔽生效；
 * - `failed`：摘要**没能生成**（模型调用失败或回了空摘要）。这是本进程已知的事实，
 *   因此如实记下来，而不是把锁悬着——悬着的锁与「进程死在压缩中间」无从区分；
 * - `abandoned`：孤儿锁被回收。日志删不掉，所以"处理孤儿锁"只能是补一条写明原因的
 *   结束标记；悄悄当它不存在等于把事故现场抹掉。
 */
export const COMPACTION_OUTCOMES = ['completed', 'failed', 'abandoned'] as const;
export type CompactionOutcome = (typeof COMPACTION_OUTCOMES)[number];

/**
 * 压缩的**结束标记**（锁的后半）。
 *
 * **必须最后写入**：先写它再写摘要的实现，会在两次写入之间的崩溃里留下一条
 * 声称压缩已完成、却没有摘要的记录——那是一条谎报，比没有记录更坏。
 */
export interface CompactionFinishedEvent extends SessionEventBase {
  readonly type: 'compaction.finished';
  readonly compactionId: string;
  readonly outcome: CompactionOutcome;
  /** 非 `completed` 时的原因原文。 */
  readonly reason?: string;
  /** `completed` 时摘要事件所在的序号。 */
  readonly summarySeq?: number;
}

export type BookkeepingEvent =
  | SessionStartedEvent
  | RunModelEvent
  | SessionForkedEvent
  | SessionNoticeEvent
  | CompactionStartedEvent
  | CompactionFinishedEvent;

export type SessionEvent = ModelVisibleEvent | BookkeepingEvent;
export type ModelVisibleEventType = ModelVisibleEvent['type'];
export type SessionEventType = SessionEvent['type'];

/**
 * 模型可见事件类型的登记表。写成 `Record` 而非数组：漏登记一种类型，
 * 这个对象就不再满足类型约束，编译当场失败。
 */
const MODEL_VISIBLE: Readonly<Record<ModelVisibleEventType, true>> = {
  'system.prompt': true,
  'user.message': true,
  'assistant.message': true,
  'tool.result': true,
  'memory.injected': true,
  'work.injected': true,
  'compaction.summary': true,
  'subagent.report': true,
};

export const MODEL_VISIBLE_EVENT_TYPES = Object.keys(
  MODEL_VISIBLE,
) as readonly ModelVisibleEventType[];

export function isModelVisible(event: SessionEvent): event is ModelVisibleEvent {
  return Object.hasOwn(MODEL_VISIBLE, event.type);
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

export type ModelContentBlock = TextBlock | BlobBlock | ToolUseBlock | ToolResultBlock;

/** 消息的出身：它由哪个会话的哪条日志记录、哪种事件派生而来。 */
export interface MessageOrigin {
  readonly sessionId: SessionId;
  readonly seq: number;
  readonly sourceType: ModelVisibleEventType;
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
