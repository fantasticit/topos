/**
 * Agent 事件：一次运行中已经发生的既成事实，由服务端单向推给客户端。
 *
 * 事件只描述"发生了什么"。工具展示快照走追加式物化回执，不改这些冻结事件的载荷；
 * 宿主只校验和渲染，不按工具名维护第二张文案表。
 */
import type {
  MemberProgressEvent,
  MemberReportEvent,
  MemberStartedEvent,
  MemberStatusEvent,
} from './member.js';
import type { SubagentReportEvent, SubagentStartedEvent, SubagentStatusEvent } from './subagent.js';
import type { WorkDeltaEvent, WorkFocusEvent } from './work.js';

/** 工具的粗粒度类别：宿主据此决定图标、危险度与折叠策略，无需认识具体工具名。 */
export const TOOL_KINDS = ['read', 'write', 'exec', 'search', 'ask', 'other'] as const;
/**
 * 内置类别保持闭集；扩展工具可以把自己的稳定类别写入只追加事实。
 * 协议消费者必须把未知字符串按 `other` 展示，而不能要求 core 复制插件词汇表。
 */
export type ToolKind = (typeof TOOL_KINDS)[number] | (string & {});

/** 工具调用的结局。rejected = 审批未通过；cancelled = 运行被中断。 */
export const TOOL_STATUSES = ['ok', 'error', 'rejected', 'cancelled'] as const;
export type ToolStatus = (typeof TOOL_STATUSES)[number];

/**
 * 一次运行的结局。
 *
 * `max_turns` 是**伪成功**：轮次预算耗尽而任务未必完成。它与 `ok` 分开，
 * 否则调用方会把"没做完"当"做完了"，这是最贵的一类静默错误。
 *
 * `truncated` 同理，且更隐蔽：输出撞上长度上限而被截断时，**截出来的那半段往往看着是完整的**。
 * 混进 `ok` 会直接污染评测（一个半截答案被判为通过）；混进 `error` 又会让宿主
 * 对一次**本可续写**的运行做出错误处置（丢弃重来，而不是接着写）。
 * 它既不是正常结束、也不是出错、更不是轮次耗尽，只能是第五个状态（design D9）。
 *
 * 新增本状态属**次版本**变更（`version.ts` 的 `PROTOCOL_MINOR_VERSION`）：
 * 旧端不认识 `truncated`，但它判成功的依据是「等于 `ok`」而非「不等于 `error`」，
 * 于是会安全地判为非成功——这正是前向兼容规则要的那种降级方向。
 *
 * `unknown_stop` 是第六态：**端点回了一个本端不认识的终止原因**。
 * 它与「端点什么都没回」不是一回事——后者仍是错误（`MODEL_STOP_REASON_MISSING`），
 * 因为那意味着我们连一个字都没收到；而这里模型确实答完了话，只是它对"为什么停"
 * 的说法不在本端的词汇表里（实测兼容端点会回 `insufficient_system_resource` 这类值）。
 * 判成 `ok` 是错的：那会把「输出被截断」伪装成「完成」，污染评测也误导宿主。
 * 判成 `error` 同样是错的：一次**已经答完**的运行会整轮失败，用户看到的是每一句都报错。
 * 严格性因此落在**如实报告收到了什么**上——终态独立，端点原样回的字符串随
 * `notice` 事件与会话日志留痕，而不是拒绝继续。
 *
 * 新增本状态同属**次版本**变更，理由与 `truncated` 一字不差：判成功的依据是
 * 「等于 `ok`」，旧端遇到未知状态一律落在非成功一侧。
 */
export const RUN_STATUSES = [
  'ok',
  'error',
  'interrupted',
  'max_turns',
  'truncated',
  'unknown_stop',
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** 仅 `ok` 算成功；其余五态各有各的后续处理，不得合并。 */
export function isSuccessfulRun(status: RunStatus): boolean {
  return status === 'ok';
}

/** 消息通道：正式回答与思考过程分开，宿主可只显示前者。 */
export const MESSAGE_CHANNELS = ['answer', 'reasoning'] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

export const NOTICE_LEVELS = ['info', 'warn'] as const;
export type NoticeLevel = (typeof NOTICE_LEVELS)[number];

/** 结构化错误。`code` 供程序分支，`message` 供人读，两者都必须有。 */
export interface ToposError {
  readonly code: string;
  readonly message: string;
  /** 是否值得重试；缺省视为不可重试。 */
  readonly retryable?: boolean;
}

/**
 * 用量统计。可变对象——它是累加器，运行期被就地累加，收尾时随 `run.finished` 发出。
 * 缓存读写分列，因为二者计价不同，合并后无法归因成本。
 */
export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  turns: number;
  wallMs: number;
}

export function emptyUsage(): Usage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    turns: 0,
    wallMs: 0,
  };
}

export interface RunStartedEvent {
  readonly type: 'run.started';
  /**
   * 本次运行的标识。**与帧头的 `runId` 是同一个值，冗余是有意的。**
   *
   * 帧头有它而事件没有时，视图层为了同时呈现运行标识与运行开始时的其它信息，
   * 就必须跨层去取帧头——而视图层本不该认识传输帧。冗余一个字段的成本是一次性的
   * （每次运行多几个字节，一次运行只有一条 `run.started`），跨层取的成本是持续的。
   *
   * 新增本字段属**次版本**变更：老端多收一个不认识的字段，按"未知字段一律忽略"处置。
   */
  readonly runId: string;
  /** 所属会话标识；协议层不解释其结构。 */
  readonly sessionId?: string;
}

export interface RunFinishedEvent {
  readonly type: 'run.finished';
  readonly status: RunStatus;
  readonly usage: Usage;
  /**
   * 本次运行里**单次**模型请求的最大输入量（含缓存命中与写入）。`usage` 是各步之和，
   * 拿它去比上下文窗口比的是"烧了多少"而不是"装了多少"。一次请求都没成功时缺省。
   * 与会话日志里 `run.settled.peakInputTokens` 是同一个值（协议 33）。
   */
  readonly peakInputTokens?: number;
  /** 仅 `status === 'error'` 时有意义。 */
  readonly error?: ToposError;
  /**
   * **谁掐的**。仅 `status === 'interrupted'` 时有意义，取自中止信号的 `reason`。
   *
   * 没有它的时候，一次中止在线上只剩一个状态词，而能掐一次运行的至少有三样：
   * 用户按了停止、会话被归档、宿主收场（sidecar 重启时客户端会自动重连重生，
   * 用户根本看不到进程换过）。**三者同形，且界面对 `interrupted` 是完全静默的**
   * ——用户看到的就是"上一轮对话莫名结束了"，那是实测原话。
   *
   * **中止方不给原因时就没有这个字段**，不编一个：编出来的那句话会被当成事实，
   * 而"不知道是谁掐的"本身就是要如实说出口的东西。
   */
  readonly interruptedBy?: string;
}

export interface MessageDeltaEvent {
  readonly type: 'message.delta';
  readonly channel: MessageChannel;
  readonly text: string;
  /** 同一条消息的多个增量共享同一个 id，便于客户端分条拼接。 */
  readonly messageId?: string;
}

/**
 * 一段文本输出完毕。**界面据它把该段冻结进静态区**，此后不再参与重绘。
 *
 * 为什么必须是一个独立事件，而不是"标识变了"或"给最后一个增量打个标记"：
 *
 *  - **"标识变了"是推断，不是信号。** `MessageDeltaEvent.messageId` 是可选的，
 *    缺省时连这条线索都没有；而即便有，一段文本后面若不再有第二段，
 *    标识就永远不会变，最后一段于是永远冻不了。
 *  - **打在增量上的"这是最后一条"做不到。** 要知道某个增量是最后一条，
 *    发送侧必须先扣住它、等下一条来了才敢发——那等于给**每一个**增量都加一跳延迟，
 *    而这条路径恰恰是全协议最在意延迟的地方。独立的终止事件只多一帧，不延迟任何东西。
 *  - **段可能以零长度收尾。** 重试后模型重新生成出更短的内容时，一次收尾可能不带
 *    任何新文本；挂在增量上的标记这时无处安放。
 *
 * **定位靠通道而不是标识**：协议约定同一通道在任一时刻至多有一个未结束的文本段，
 * 于是本事件天然覆盖"未携带标识的文本段"——`channel` 永远在。
 * `messageId` 仍然给出（若发送侧知道），供需要按消息归档的消费者对齐。
 *
 * 新增本事件属**次版本**变更：老端把它当未知类型经 `$unknown` 逃生舱接住，
 * 于是退回增补之前的推断式冻结——降级方向安全，只是没那么早冻结而已。
 */
export interface MessageEndEvent {
  readonly type: 'message.end';
  readonly channel: MessageChannel;
  /** 该段的消息标识；发送侧不知道时缺省，**不影响界面判定结束**。 */
  readonly messageId?: string;
}

export interface ToolStartedEvent {
  readonly type: 'tool.started';
  readonly callId: string;
  readonly kind: ToolKind;
  readonly name: string;
  /** 工具入参，形状由工具自定；协议层原样透传。 */
  readonly input?: unknown;
}

/**
 * 工具执行中的进度增量。**是否发送由工具自己决定**，瞬时工具一条都不发。
 *
 * 有它之前，一条跑几分钟的命令在界面上是一整段纯静默——而那恰恰是最需要反馈的场合。
 *
 * 三条口径：
 *
 *  - **载荷是自由文本，协议不解释。** 命令输出、阶段名、百分比，随工具怎么写；
 *    界面只负责往对应的那一行追加。
 *  - **不参与成败判定。** 本事件在结构上就没有表达结局的位置：结局只由
 *    `tool.finished` 给出。进度里出现 "error" 字样也不算失败。
 *  - **只在 `tool.started` 与 `tool.finished` 之间有意义。** 落在结束之后的进度，
 *    界面本该已经把那一行冻结了，接收方可以直接丢弃。
 *
 * **节流不在协议层做。** 一次构建的每一行输出都可能是一条，频率能到每秒数千；
 * 协议既不合并也不丢弃——它无从知道哪几行可以合。合并与限频的责任在**发送侧**
 * （工具自己按行或按时间窗聚合）或**渲染侧**（界面按帧合并后再提交），
 * 二者至少要有一个真的做了，否则高频事件会把渲染拖垮。
 *
 * 新增本事件属**次版本**变更：老端把它当未知类型接住，退回"只有起止两个点"的旧观感。
 */
/**
 * 模型**正在生成**这次工具调用的入参。工具本身还没开始执行。
 *
 * ## 为什么必须有它
 *
 * 一次响应的绝大部分 token 可能全花在工具入参上——让 agent 写一个单文件 HTML，
 * 它会用几分钟流式吐出 `Write` 的 `content`。那段时间里：没有 `text_delta`
 * （它不是在说话）、没有 `tool.started`（那要等整个响应流完才发）、
 * 会话日志更晚（`assistant.message` 只在响应完整结束后落盘）。
 *
 * 于是界面从上一条工具结果之后就是一整段静默，而**「模型正在写一个大文件」与
 * 「端点挂了」长得一模一样**——这两件事的处置却完全相反：一个该等，一个该中断。
 * 实测里这段静默是 9 分 55 秒。
 *
 * ## 三条口径
 *
 *  - **不带入参正文，只带累计字节数。** 入参可能是密钥，也可能是几万字符的文件正文；
 *    把它推给每一个宿主是另一个问题，而"它在写一个多大的东西"用一个数就够了。
 *  - **`tool.started` 之前，且不保证成对。** 模型改主意、响应中断、端点吐了一半，
 *    都会让某个 `callId` 只有 pending 而没有 started。接收方据此画的行必须能被
 *    后续的 `tool.started` 顶替，也必须能在运行结束时自行收场。
 *  - **节流在发送侧做**（与 `tool.progress` 同规矩）：入参分块的频率能到每秒数百，
 *    协议不合并也不丢弃。
 *
 * 新增本事件属**次版本**变更：老端把它当未知类型经 `$unknown` 逃生舱接住，
 * 退回增补之前那段静默——降级方向安全。
 */
export interface ToolPendingEvent {
  readonly type: 'tool.pending';
  readonly callId: string;
  readonly name: string;
  /** 已收到的入参字节数。**不是正文**，只是"它在写一个多大的东西"。 */
  readonly bytes: number;
}

export interface ToolProgressEvent {
  readonly type: 'tool.progress';
  readonly callId: string;
  /** 自由文本增量。接收方按 `callId` 追加到对应的那一行。 */
  readonly text: string;
}

export interface ToolFinishedEvent {
  readonly type: 'tool.finished';
  readonly callId: string;
  /** 重复携带 kind：断线续传后客户端可能没见过对应的 tool.started。 */
  readonly kind: ToolKind;
  /**
   * 工具名。**重复携带的理由与 `kind` 一字不差**：断线续传后接入的消费者
   * 可能从未见过对应的 `tool.started`。
   *
   * 既然为此重复了类别，就没有任何理由不重复名称——缺了它，续传后的界面
   * 只能显示一个无意义的调用标识（`call_00_NYrRfDCVk0no…` 这种形态）。
   * 类别只够决定图标与折叠策略，回答不了"刚才跑的到底是哪个工具"。
   *
   * 新增本字段属**次版本**变更：老端多收一个不认识的字段，按"未知字段一律忽略"处置；
   * 反过来，增补之前的发送端不发它，解码器**也不替它补**——那会破坏
   * 「已知事件对象原样转发」这条更根本的性质。消费者应把它视为可能缺省的值。
   */
  readonly name: string;
  readonly status: ToolStatus;
  readonly durationMs?: number;
  readonly error?: ToposError;
}

/**
 * 预览摘要在协议上的形态。三项都可缺。
 *
 * `thumbnail` 与 `locator` 一样是**不透明定位符**，不是地址：把它换成 `<img src>` 能用的
 * 东西是宿主的职责。协议给出 URL 就等于假定取回一定经 HTTP，而命令行那一端根本没有
 * HTTP——它把定位符解析成本地路径。
 */
export interface ArtifactPreviewView {
  readonly thumbnail?: string;
  readonly excerpt?: string;
  readonly pages?: number;
  readonly resource?: {
    readonly locator: string;
    readonly mediaType: string;
  };
}

/**
 * 产物在协议上的形态（`topos-artifacts` design D8）。
 *
 * **这里没有下载地址，只有不透明定位符。** 这不是省事，是分层：授权属于宿主，
 * Web 宿主把定位符换成一个带授权的端点，命令行把它解析成本地路径。协议一旦写进
 * 一个 URL，就同时假定了「存在 HTTP」「授权已经做完」「这个地址此刻有效」三件事，
 * 而三件里没有一件是协议能保证的——事件是会被落进日志、隔天回放的。
 *
 * `kind` 刻意是**不透明字符串**而不是枚举：粗分类的取值集合归产物模块所有，
 * 协议照抄一份，两边迟早漂移；更要紧的是，对端将来多出一档新分类时，
 * 枚举会让整条帧当场被拒——而那正是"次版本只表达多了些什么"要防的事。
 */
export interface ArtifactView {
  /** 不透明标识。**不得从中解析出名称、路径或时间。** */
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly mediaType: string;
  readonly bytes: number;
  /** 内容摘要，供完整性校验与去重判断。 */
  readonly digest: string;
  readonly createdAt: number;
  readonly labels: readonly string[];
  /** 溯源。会话标识不在其列：事件流本身已经属于某次会话。 */
  readonly origin: {
    readonly runId: string;
    readonly workItemId?: string;
    readonly tool?: string;
  };
  /** 不透明定位符。**宿主负责把它转成本端可用的取回方式。** */
  readonly locator: string;
  readonly preview?: ArtifactPreviewView;
}

/**
 * 一件产物已发布。
 *
 * 新增本事件属**次版本**变更：老端把它当未知类型经 `$unknown` 逃生舱接住，
 * 降级成一行通用提示。降级方向安全——少显示一张产物卡片，不会让任何既有判定出错。
 */
export interface ArtifactPublishedEvent {
  readonly type: 'artifact.published';
  readonly artifact: ArtifactView;
}

/**
 * 一件产物被另一件取代。
 *
 * **只发标识，不发整份视图**：取代关系是链上的一条边，接收方手里已经有两端的元数据
 * （各自的 `artifact.published` 早已发过）。重发一整份视图既浪费，又制造出
 * 「同一件产物有两份可能不一致的元数据」这种没人处理得了的形态。
 *
 * 同属**次版本**变更，理由与上一条一字不差：老端经逃生舱接住，退回"并列显示两个版本"
 * 的旧观感——那正是版本链没被声明时本来就会出现的形态，不是新的错误状态。
 */
export interface ArtifactSupersededEvent {
  readonly type: 'artifact.superseded';
  /** 被取代的那一件。 */
  readonly id: string;
  /** 取代它的那一件。 */
  readonly by: string;
}

/**
 * 上下文用量临近上限（`topos-context` 的「上下文临近上限时提醒」）。
 *
 * **这是事前的估算，不是端点的回执。** 端点从不在请求前告诉你还剩多少，撞上限时给的
 * 也只是一句措辞各异的错误（识别它是 `model/overflow.ts` 的活）。本事件由本端在发出
 * 请求之前算出来，好让宿主还来得及压缩或者问用户。
 *
 * 三个数一个都不能少：
 *
 *  - **缺 `estimatedTokens`**，宿主只能显示一句"快满了"，既不能画进度条也不能定策略；
 *  - **缺 `limitTokens`**，估算值就是个没有分母的数字——20 万在两百万的窗口里毫无意义；
 *  - **缺阈值**，宿主分不清这是"刚过第一档"还是"已经踩到最后一档"，而两者的处置
 *    （提示一句 vs 立刻压缩）完全不同。
 *
 * `thresholdTokens` 与 `thresholdRatio` **都带**，看似冗余，其实不然：比例是配置里写的
 * 那个数，绝对值是本端实际拿去比较的那个数，两者之间隔着一次取整。接收方自己再算一遍
 * 就等于复制本端的取整规则，而那条规则将来一改，两端的判断就会在边界上分岔。
 *
 * **`limitTokens` 是配置来的**：兼容端点普遍不报自己的上下文窗口，这个数只能由宿主按
 * 模型名配置。事件如实把它带上，正是为了让"它是谁说的"这件事在事后可查。
 *
 * 新增本事件属**次版本**变更：老端把它当未知类型经 `$unknown` 逃生舱接住，
 * 降级成一行通用提示或干脆不显示——它不改变任何既有判定，最坏也只是回到增补之前
 * 「没有提醒」的状态。
 */
export interface ContextPressureEvent {
  readonly type: 'context.pressure';
  /** 估算的用量。**是估计不是精确值**，量级正确、方向偏高（见 `context/estimate.ts`）。 */
  readonly estimatedTokens: number;
  /** 本端认定的上下文上限，来自配置而非端点。 */
  readonly limitTokens: number;
  /** 触发的阈值，占上限的比例。 */
  readonly thresholdRatio: number;
  /** 该阈值折成的绝对 token 数——本端实际拿来比较的就是它。 */
  readonly thresholdTokens: number;
}

export interface NoticeEvent {
  readonly type: 'notice';
  readonly level: NoticeLevel;
  readonly message: string;
  readonly code?: string;
  /** 被这条提示投影的事实发生时刻（epoch 毫秒）。 */
  readonly at?: number;
}

export interface ErrorEvent {
  readonly type: 'error';
  readonly error: ToposError;
}

/** 协议本版已定义的全部事件。 */
export type KnownAgentEvent =
  | RunStartedEvent
  | RunFinishedEvent
  | MessageDeltaEvent
  | MessageEndEvent
  | ToolStartedEvent
  | ToolPendingEvent
  | ToolProgressEvent
  | ToolFinishedEvent
  | ArtifactPublishedEvent
  | ArtifactSupersededEvent
  | ContextPressureEvent
  // 工作项的两个事件定义在 `./work.js`：协议层要**自己声明**一份工作项的线上形状
  // （不引运行时的 `WorkItem`），那份形状连同增量语义的理由塞进本文件会撑破行数上限，
  // 且它本就是一个独立的契约单元，与"发生了什么"这一层不是一回事。
  | WorkDeltaEvent
  | WorkFocusEvent
  // 子代理的三个事件定义在 `./subagent.js`，分文件的理由与工作项那两个一字不差：
  // 协议层要**自己声明**一份子代理的线上形状（不引运行时的 `SubagentSpec` /
  // `SubagentReport`），那份形状连同"为什么中间过程一条都不上线"的理由塞进本文件
  // 会撑破行数上限，且它本就是一个独立的契约单元。
  | SubagentStartedEvent
  | SubagentStatusEvent
  | SubagentReportEvent
  // 团队成员的三个事件定义在 `./member.js`，分文件的理由与上面两组一字不差。
  // 它们与子代理那三个**不是同一组**：成员是配置里的具名条目、由一项工作指派而起，
  // 因此定位靠「成员名 + 工作项标识」而不是一个不透明标识加父子链。合并成一组
  // 就要在字段上再分一次流，而那正是"三类而不是一类"要防的猜谜。
  | MemberStartedEvent
  | MemberStatusEvent
  | MemberReportEvent
  | MemberProgressEvent
  | NoticeEvent
  | ErrorEvent;

/**
 * 未知事件的保留类型名。
 *
 * 它**只出现在解码结果里，永不出现在线上**：解码器把任何自己不认识的事件包成这个分支，
 * 原对象整体挂在 `payload` 上，编码时再原样还原。
 *
 * 为什么另起一个字面量，而不是简单地让 `type` 退化成 `string`：一旦 `type` 是 `string`，
 * 所有 switch 的 default 分支就永远可达，将来新增已知事件类型时 TypeScript 再也不会
 * 提醒任何一处漏改——逃生舱会把穷尽性检查一起赔进去。用保留字面量则两者兼得。
 */
export const UNKNOWN_EVENT_TYPE = '$unknown';

/** 逃生舱：本端不认识的事件，载荷原样保留交给上层（例如降级成一行通用提示）。 */
export interface UnknownAgentEvent {
  readonly type: typeof UNKNOWN_EVENT_TYPE;
  /** 对端声明的原始 type。 */
  readonly unknownType: string;
  /** 原样保留的整个事件对象（含它自己的 `type` 字段）。 */
  readonly payload: unknown;
}

export type AgentEvent = KnownAgentEvent | UnknownAgentEvent;

export type KnownAgentEventType = KnownAgentEvent['type'];
/** 含逃生舱在内的全部判别值——穷尽 switch 需要覆盖它们。 */
export type AgentEventType = AgentEvent['type'];

/**
 * 已知事件类型全集。写成 Record 而非数组字面量，是为了让「新增了已知类型却忘了登记」
 * 变成一个编译错误：少一个键，这个对象就不再满足 `Record<KnownAgentEventType, true>`。
 */
const KNOWN_EVENT_TYPES: Readonly<Record<KnownAgentEventType, true>> = {
  'run.started': true,
  'run.finished': true,
  'message.delta': true,
  'message.end': true,
  'tool.started': true,
  'tool.pending': true,
  'tool.progress': true,
  'tool.finished': true,
  'artifact.published': true,
  'artifact.superseded': true,
  'context.pressure': true,
  'work.delta': true,
  'work.focus': true,
  'subagent.started': true,
  'subagent.status': true,
  'subagent.report': true,
  'member.started': true,
  'member.status': true,
  'member.report': true,
  'member.progress': true,
  notice: true,
  error: true,
};

/**
 * **会话日志投影成事件流时用的提示码。**
 *
 * 日志里只有会话事实，协议里没有"用户说了什么"这种事件——那个方向的东西不由
 * agent 发出。投影因此只能把它降级成一条带码的 `notice`，而消费者要把这条重新
 * 认回"用户那一轮"，靠的就是这个码。
 *
 * **住在协议层不是随手放的**：产生方在 core、消费方在各个宿主的界面里，两边各写
 * 一份字符串字面量的下场是改一次码就有一端悄悄不认了——历史里用户说的话会从界面上
 * 整段消失，且没有任何报错。
 */
export const REPLAY_NOTICE_CODES = {
  /** 用户当初说的那一句。 */
  user: 'topos.replay.user',
  /** 派生标记。 */
  forked: 'topos.replay.forked',
  /** 两阶段物化尚未补齐；原事实在恢复前不得进入 transcript。 */
  materializationPending: 'topos.replay.materialization-pending',
  /** 物化身份或内容冲突；必须明确报错，不得伪装成可恢复的 pending。 */
  materializationConflict: 'topos.replay.materialization-conflict',
  /** 收尾：**说的是重放本身，不是当时那次运行**——日志不记录运行结局。 */
  outcomeUnknown: 'topos.replay.outcome-unknown',
} as const;

export const AGENT_EVENT_TYPES = Object.keys(KNOWN_EVENT_TYPES) as readonly KnownAgentEventType[];

/** 只认协议已定义的事件类型；逃生舱的保留名不算已知类型。 */
export function isAgentEventType(value: unknown): value is KnownAgentEventType {
  return typeof value === 'string' && Object.hasOwn(KNOWN_EVENT_TYPES, value);
}

/**
 * 扩展事件的线上类型：`<pluginId>.<name>`（`topos-pluggable-core` D4）。
 *
 * ## 它不是新增的协议机制
 *
 * 承载它的是 `codec.ts` 已有的 `$unknown` 逃生舱：core 认不出这个类型，于是把整个
 * 事件对象原样收进 `payload`，编码时再原样吐回去。**协议因此不抬次版本**——次版本
 * 已经为单个能力块抬过六次，而那正是要止住的事。
 *
 * ## 代价，写死在这里
 *
 * core 不解释扩展事件 = core 也**无法机检**该事件的「模型可见即已记录」。那条纪律
 * 由扩展自己守（`session/model-visible.ts` 里 D3 的那条契约用例是扩展包自己的责任）。
 * 已验证的降级证据：命令行的 `translate.ts` 今天就在静默丢弃八种**已知**事件，
 * 没有崩、没有报错——宿主"不认识某块的事件"这条路本来就是通的。
 *
 * @throws TypeError 组合出来的名字撞上核心事件类型时。这不是理论风险：核心事件
 * 类型本身就是 `<域>.<名>` 的形状，一个叫 `run` 的插件注册 `started` 就会被 core
 * 当成自己的 `run.started` 解释掉。
 */
export function extensionEventType(pluginId: string, name: string): string {
  const type = `${pluginId}.${name}`;
  if (isAgentEventType(type)) {
    throw new TypeError(
      `扩展事件类型 ${type} 与协议自带的事件类型撞名；core 会把它当成自己的事件解释掉。`,
    );
  }
  return type;
}

/**
 * 这是不是一个扩展事件的线上类型。
 *
 * 判据两条，缺一不可：**带命名空间**（有点号）且**不是核心已知类型**。裸名
 * （`notice` / `error` 那种形状）是核心保留的，不许扩展占用。
 */
export function isExtensionEventType(value: unknown): boolean {
  return typeof value === 'string' && value.includes('.') && !isAgentEventType(value);
}

export function unknownAgentEvent(unknownType: string, payload: unknown): UnknownAgentEvent {
  return { type: UNKNOWN_EVENT_TYPE, unknownType, payload };
}

export function isUnknownAgentEvent(event: AgentEvent): event is UnknownAgentEvent {
  return event.type === UNKNOWN_EVENT_TYPE;
}

export function isKnownAgentEvent(event: AgentEvent): event is KnownAgentEvent {
  return event.type !== UNKNOWN_EVENT_TYPE;
}
