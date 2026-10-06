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
import type { RunStatus, Usage } from '../protocol/events.js';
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
 * **只取类型**。`tools/` 与本模块此前互相值引过（`memory-tools.ts` 值引 `MEMORY_SCOPES`，
 * 那条边随记忆外置一起没了）；type-only 在编译后整条擦除，运行时不会再长出环。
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
  readonly reasoning?: string;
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

/**
 * 记忆的作用域。**四级**：运行 / 会话 / 工作区 / 用户。
 *
 * `run` 是 P8 补上的第四级——P1 只留了三级，而 spec 与 design §12 一直说的是四级。
 * 两个独立实施者各自撞到同一处后补齐：少了它，`memory.injected` 表达不出运行级注入，
 * 而"这条记忆活到什么时候"就只能靠调用方自己记着。
 *
 * 寿命分两档：`user` / `workspace` 落盘长期存活且**只由显式写入产生**；
 * `session` / `run` 只活在对应作用域的生命周期里——它们的生存期就是那个作用域本身。
 *
 * **它留在 core 只为描述已经写入日志的旧记录**。当前记忆实现拥有自己的记录模型，
 * 不再生产 `memory.injected`，也不再把它投影进模型历史。
 */
export const MEMORY_SCOPES = ['run', 'session', 'workspace', 'user'] as const;
export type MemoryScope = (typeof MEMORY_SCOPES)[number];

/**
 * 旧记忆注入记录。当前记忆机制已由 `topos.memory.context` 扩展事件直接替换；
 * 这条旧记录仅供观察层读取，不属于模型可见输入，也没有生产者或投影器。
 */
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
 *
 * **发它的代码与投影它的规则都在 `@topos/plugin-context`**：core 只留类型。
 */
export interface CompactionSummaryEvent extends SessionEventBase {
  readonly type: 'compaction.summary';
  readonly summary: string;
  readonly replacesThroughSeq: number;
  /** 新日志可限制摘要及其遮蔽只对匹配受众生效；缺省保持旧日志的全局语义。 */
  readonly audience?: Readonly<Record<string, string>>;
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
  /**
   * 派它出去时点的那个专家。**不透明字符串**，与 `SubagentStartedEvent.expert` 同源。
   *
   * 那一条是 agent 事件，跑完就散了；于是"哪个专家用得最多"这种再自然不过的问题
   * 从日志里答不出来——日志里只剩一个 `subagentId`，而那是个随机标识。
   *
   * **缺省是允许的**：老日志没有它，且专家本来就可以不点（那时是通用子代理）。
   */
  readonly expert?: string;
  /** 完整产出的定位符（发生过溢出时）。 */
  readonly locator?: BlobLocator;
}

/**
 * 团队成员落终态之后，把团长**叫醒**的那一条。
 *
 * **是通知，不是结论**：正文说的是"哪条工作项进了什么终态、去黑板按什么主题取"，
 * 结论本身仍然只在黑板上。把结论塞进这条路等于把 D5 禁掉的父子直连收件箱换个名字
 * 重开一遍（`topos-team-runtime` D5：成员的结论不走父子直连通道）。
 *
 * **专用事件而不是骑在 `user.message` 上**：那会让一条运行时通知在转录里长得像
 * 用户说的话，而按 `role === 'user'` 分块的界面会据此另起一块。也不骑在
 * `work.injected` 上——工作项视图的幂等指纹取自"最近一条仍然可见的 `work.injected`
 * 正文"，混进去会顶替它、让下一步的工作项视图白白重发一遍（`subagent.report`
 * 为同一条理由也开了自己的事件）。
 *
 * `text` 是进模型上下文的**全文**：投影只做搬运，不拼任何东西（design §7）。
 */
export interface MemberWakeupEvent extends SessionEventBase {
  readonly type: 'member.wakeup';
  readonly text: string;
  readonly member: string;
  readonly workItemId: string;
  readonly status: 'completed' | 'failed' | 'interrupted';
}

export type ModelVisibleEvent =
  | SystemPromptEvent
  | UserMessageEvent
  | AssistantMessageEvent
  | ToolResultEvent
  | WorkInjectedEvent
  | CompactionSummaryEvent
  | SubagentReportEvent
  | MemberWakeupEvent;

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
  readonly thinking?: import('../protocol/thinking.js').ThinkingRequest;
  readonly type: 'run.model';
  readonly runId: string;
  /** 端点上的模型名，**与请求里那个一字不差**。记一个不同的比不记更糟。 */
  readonly model: string;
  /** 档案 id（`config.json` 里那条）。缺省表示这次不是从档案来的（环境变量直配）。 */
  readonly profileId?: string;
}

export interface RunToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: import('../tools/types.js').ToolInputSchema;
}

/** 首个模型请求前冻结的最终工具表；记账用，不投影进模型历史。 */
export interface RunToolsEvent extends SessionEventBase {
  readonly type: 'run.tools';
  readonly runId: string;
  readonly tools: readonly RunToolDefinition[];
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
   * **谁掐的**。仅 `status === 'interrupted'` 时有意义，与 `run.finished` 的同名字段同源。
   *
   * 不给原因时**字段缺席**，不编一个：编出来的会被当成事实，而"不知道是谁掐的"
   * 本身就该如实说出口。
   */
  readonly interruptedBy?: string;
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
 * 永远不会有人来闭合它，那是孤儿锁，须被显式回收（`@topos/plugin-context` 的 `lock.ts`）。
 *
 * `instruction` 是生成摘要时发给模型的那段指令原文。留它是为了让那次调用的输入
 * **可从日志逐字重建**——调用的另一半（被遮蔽区间的投影）本来就在日志里。
 *
 * **发它的代码在 `@topos/plugin-context`**：core 只留类型（它已冻进 v1）。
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
  /** 生成调用使用的受众；与 instruction 一起保证调用输入可以从日志精确重建。 */
  readonly audience?: Readonly<Record<string, string>>;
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
}

export type BookkeepingEvent =
  | SessionStartedEvent
  | RunModelEvent
  | RunToolsEvent
  | RunSettledEvent
  | SessionForkedEvent
  | SessionNoticeEvent
  | ApprovalRequestedEvent
  | ApprovalResolvedEvent
  | MemoryInjectedEvent
  | CompactionStartedEvent
  | CompactionFinishedEvent;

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
  | { readonly kind: 'reasoning'; readonly text: string };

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
