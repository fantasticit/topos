/**
 * 从会话日志重建事实的**词汇表**（`topos-observability` design D6）。
 *
 * 本目录只回答一件事：「日志里发生过什么」。它**不回答**「这台机器行不行、下一步
 * 该干什么」——那是部署知识，住在 `@topos/doctor`。切分不是按「统计 / 诊断」，
 * 是按**事实与判断**：判断各写一份的下场是同一台机器上两个客户端给出不同结论，
 * 而那种分叉不会有人发现（先例见 `node/command-capability.ts` 与宿主的
 * `sandbox-remedy.ts`）。
 *
 * 因此这一层里**没有一个字是给人看的文案**：所有失败都以码计数，措辞留给消费者。
 */
import type { RunStatus } from '../protocol/events.js';
import type { ExtensionDisplay } from '../protocol/presentation.js';
import type { RunToolDefinition, SessionEvent, SessionEventType } from '../session/types.js';
import type { StoredRecord } from '../store/types.js';
import type { ToolErrorCode } from '../tools/types.js';

/**
 * 一份会话日志。**这是折叠器唯一的入参形状**——不吃路径、不吃 store、不吃句柄。
 *
 * 理由是本仓反复吃过的那个亏：聚合逻辑一旦和文件遍历长在一起，「连续天数怎么算」
 * 这种真正有内容的判断就只能靠造一棵临时目录树来测，而那种用例在算错的时候照样绿。
 */
export type SessionRecords = readonly StoredRecord<SessionEvent>[];

/** 日键，`YYYY-MM-DD`。哪一天由 `timeZoneOffsetMinutes` 切，不是本模块拍脑袋定的。 */
export type DayKey = string;

/** 名字 → 次数。合并就是逐键相加，因此天然可结合。 */
export type CountMap = Readonly<Record<string, number>>;

/** 排行里的一项。排序是**全序**（次数降序、同次数按名字升序），合并顺序改不动它。 */
export interface RankEntry {
  readonly name: string;
  readonly count: number;
}

/**
 * token 小计。
 *
 * `runs` 是**有记账的运行条数**，它同时是「有没有数据」这个问题的答案：
 * `runs === 0` 意味着这段日志里一条 `run.settled` 都没有，四个数字**不是零消耗，
 * 是没有数据**（design D8）。消费者据它决定那一栏显示还是整个不显示。
 */
export interface TokenTotals {
  readonly runs: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
}

export interface TokenStats extends TokenTotals {
  /**
   * 起算日：最早一条**带 `at`** 的 `run.settled` 的时刻（design D8）。
   *
   * `run.settled` 落地之前的运行，token 与失败码永久缺失且无法反推。一个只说
   * 「累计 N」而不说「从某日起算」的页面比不显示更糟——它让人以为自己看到了全貌。
   * 一条都没有时**字段缺席**，不是 0。
   */
  readonly since?: number;
}

/** 单个模型的分栏。由 `run.model` 与 `run.settled` 按 `runId` 配对得来。 */
export interface ModelStat {
  readonly model: string;
  /** 这个模型起过几次运行（`run.model` 的条数）。 */
  readonly runs: number;
  /** 其中有几次配上了 `run.settled`。与 `runs` 的差额就是记不出账的那些。 */
  readonly settledRuns: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
}

/** 失败分布。三处**分开记**：运行状态、运行错误码、工具错误码，各自回答不同的问题。 */
export interface FailureStats {
  /** `run.settled.status` → 次数。含 `ok`——分母不在同一张表里的比例是算不出来的。 */
  readonly runStatuses: CountMap;
  readonly runErrorCodes: CountMap;
  readonly toolErrorCodes: CountMap;
  /**
   * `isError` 为真的工具结果条数。
   *
   * **`toolErrorCodes` 之和永远不超过它**：两者的判据是同一条（`isError === true`），
   * 计码只是在此之上多要一个 `code`。差额就是「认得出错了、认不出错在哪一类」的那些
   * （老日志只有 `isError` 没有 `code`），不给它们编一个分类。
   *
   * 没说自己是错误却带着 `code` 的结果**两边都不计**——`ToolResult` 的类型允许
   * `{ ok: true, code }`，只看 `code` 会让上面那个差额反号。
   */
  readonly failedToolCalls: number;
}

export interface MessageStats {
  readonly user: number;
  readonly assistant: number;
}

export interface SubagentStats {
  readonly reports: number;
  /** 专家名 → 次数。**不点专家时是通用子代理**，那些不进这张表，只计进 `reports`。 */
  readonly experts: CountMap;
}

/**
 * 一份（或多份合并后的）会话日志折出来的使用统计。
 *
 * **每一项都必须能从日志重建**——「模型可见即已记录」的对偶：算得出来的一律不新增
 * 落盘，多记一份就是第二份真相，而两份真相迟早对不上且没有任何东西会报错。
 */
export interface SessionStats {
  /** 会话数。`foldStats` 折一份日志出 1（空日志出 0），跨会话靠 `mergeStats` 累加。 */
  readonly sessions: number;
  readonly turns: number;
  readonly messages: MessageStats;
  readonly tokens: TokenStats;
  /** 模型名 → 分栏。用 map 而不是排好序的数组：合并是逐键相加，与顺序无关。 */
  readonly models: Readonly<Record<string, ModelStat>>;
  /**
   * 日键 → 那天开过几轮。
   *
   * **日历的时间轴只认轮次留痕**（design D0）。这是个**设计决定**，不是「只有它带
   * `at`」这个事实的推论——`run.settled` 就带 `at`（`TokenStats.since` 正是从那里来
   * 的），只是刻意不进日历。别的事件哪怕带了 `at` 也一样不进：两个来源就是两份真相。
   */
  readonly calendar: CountMap;
  /**
   * 日键 → 那天处理的总 token（输入 + 输出 + 缓存读 + 缓存写）。
   *
   * **与 `calendar` 是两个问题，不是同一条时间轴的两个来源**：那条问"哪天开过工"
   * （只认轮次留痕，D0 说的就是它），这条问"哪天烧得多"。界面上的用量热力图要的
   * 是后者——一天开十轮小问答与一天跑一次长任务，轮次一样而 token 差两个数量级。
   *
   * 单一来源仍然成立：只由 `run.settled` 填，别的事件哪怕带了 `at` 也不进。
   *
   * 与 `TokenStats` 总量使用同一口径，确保热力图与同页总量能够直接对账；四项明细仍由
   * `TokenStats` 分栏提供。
   */
  readonly tokenCalendar: CountMap;
  /**
   * 最长连续活跃天数。
   *
   * **从 `calendar` 现算，不是折叠时累积的一个数**。这是 `mergeStats` 可结合的关键：
   * 两份各自不连续的日志合起来可能连成一整段，任何「合并时取两边最大值」的写法
   * 都会漏掉这一段，而且不会有任何东西报错。
   */
  readonly longestStreakDays: number;
  /**
   * 最长的单次会话时长（毫秒）：一份日志里最早与最晚轮次留痕之差。
   *
   * 合并时取两边更大者——它问的是「最长的那一次」，不是「一共用了多久」。
   */
  readonly longestSessionMs: number;
  /** 工具名 → 调用次数，取自 `assistant.message.toolCalls[].name`。 */
  readonly tools: CountMap;
  readonly subagents: SubagentStats;
  readonly failures: FailureStats;
}

export interface FoldStatsOptions {
  /**
   * 日界的时区偏移（分钟，东为正）。缺省 0，即按 UTC 切。
   *
   * 写成参数而不是在函数里取本机时区：折叠是纯函数，读一次 `Intl` 就等于把机器状态
   * 掺进结果，同一份日志在两台机器上会给出不同的连续天数。
   *
   * **已知口子**：固定偏移不处理夏令时。用固定偏移的地区（含本仓的主要用户）无影响；
   * 有夏令时的地区在切换那两天可能把日界切偏一小时。
   */
  readonly timeZoneOffsetMinutes?: number;
}

// ── inspectRun ────────────────────────────────────────────────────────────

/**
 * 归属推断遇到的问题（design D3）。
 *
 * 轮次留痕**不带 `runId`**，所以一次运行的范围只能靠位置界定：带该 `runId` 的
 * `run.model` 之后、带同一 `runId` 的 `run.settled` 之前。这条成立的前提是
 * **同一会话同时至多一次运行**——今天成立，但没有任何东西在运行时钉住它。
 *
 * 前提被打破时，`inspectRun` **取最近一段并把这件事报出来**，绝不默默给一个混起来
 * 的数字。不拒绝的理由：拒绝会让一个本可正常显示的页面直接空白。
 */
export const RUN_INSPECT_ISSUES = [
  /** 这次运行没有配对的 `run.settled`：老日志，或者运行还没结束 / 进程崩在中途。 */
  'unsettled',
  /** 同一个 `runId` 开了不止一次。**只取最近一段**。 */
  'reopened',
  /**
   * 段内出现了别的 `runId` 的运行留痕——并发前提被打破，段内的数字可能混了别人的。
   *
   * **判据不看那次运行闭没闭合**：段内出现一条别的 `runId` 的 `run.model` 或
   * `run.settled` 就报。一次完整嵌套（别人的两条留痕都落在段内）照样算——它同样是
   * 「同时至多一次运行」被打破的证据，而段内的工具调用与轮次确实混了两次运行的。
   * 宁可多报：报出来比默默给一个混起来的数字好（design D3）。
   */
  'overlapping',
  /**
   * 归到这次运行头上的某个子会话**一条 `run.settled` 都没有**（design D8）。
   *
   * 那份日志的消耗无从重建，而合计为了不让一个孩子出问题就把整个数字弄没，是按零
   * 把它算进去的——于是 `totalTokens` 是个**下界**。不报出来的话，界面上就成了
   * 「我派了三个专家出去，他们一个 token 都没烧」，正是 D4 要防的骗人数字。
   */
  'child-unsettled',
] as const;
export type RunInspectIssue = (typeof RUN_INSPECT_ISSUES)[number];

export interface RunInspectWarning {
  readonly issue: RunInspectIssue;
  /**
   * 触发这条告警的日志序号，供人跳回现场。
   *
   * `child-unsettled` 指的是**父段的起点**：现场在另一份会话日志里，父日志里没有
   * 对应的那一条。哪份日志看 `sessionId`。
   */
  readonly seq: number;
  /** `overlapping` 时是那个插进来的 `runId`。 */
  readonly otherRunId?: string;
  /** `child-unsettled` 时是那份缺记账的子会话。 */
  readonly sessionId?: string;
}

export interface RunToolCall {
  readonly callId: string;
  readonly name: string;
  /** 发起这次调用的 `assistant.message` 的日志序号。 */
  readonly seq: number;
  /** 结果的状态。**缺席 = 这次调用没有结果**（运行被掐在中途，或日志被截断）。 */
  readonly outcome?: 'ok' | 'error';
  readonly code?: ToolErrorCode;
}

/** 归属的依据。用于说清「这份子会话为什么算在这次运行头上」。 */
export const CHILD_ATTRIBUTIONS = [
  /** 段内有一条作证事件与它的 `localId` 对得上（今天是 `subagent.report`）。**精确**。 */
  'attested',
  /** 调用方直说它属于这次运行。不在父日志里作证的插件只能这样。 */
  'caller',
] as const;
export type ChildAttribution = (typeof CHILD_ATTRIBUTIONS)[number];

export interface ChildRunUsage {
  readonly sessionId: string;
  /** 派生会话的本地标识（`parseDerivedSessionId(sessionId).localId`）；只对作证型插件给出。 */
  readonly localId?: string;
  readonly attribution: ChildAttribution;
  /**
   * 这份子会话**自己烧的**。缺席即它一条 `run.settled` 都没有——「没有数据」不是 0。
   *
   * 与 `totalTokens` 分开的理由和 `RunDetail` 那两个数字**是同一条**（design D4）：
   * 一个自己没干什么、全靠再派出去的子代理，两个数字差得很远，而只给一个就看不出来。
   */
  readonly ownTokens?: TokenTotals;
  /**
   * **含它派出去的**：自己的 + 递归汇总孙子辈的。父运行汇总的是这一个。
   *
   * 子树里有谁缺记账时这是个**下界**（缺的那一份按零参与），而那件事由
   * `RunDetail.warnings` 的 `child-unsettled` 报出来，不默默吞掉。
   */
  readonly totalTokens?: TokenTotals;
  /** 它自己又派出去的那些。递归，层数不限。 */
  readonly children: readonly ChildRunUsage[];
}

/** 一份子会话的日志。**折叠不碰 IO**，所以由调用方读好了传进来。 */
export interface ChildSessionLog {
  readonly sessionId: string;
  readonly records: SessionRecords;
  /**
   * 派生会话的本地标识（`parseDerivedSessionId(sessionId).localId`）。宿主只对登记了
   * `attested` 的插件给出（design §23.10）。
   *
   * 给了就**必须在段内被作证过**才算这次运行的——同一个会话的两次运行各派生了一条
   * 会话时，这是唯一能把它们分开的东西。不给则按 `caller` 归属，即调用方自己
   * 担保它属于这次运行。
   */
  readonly localId?: string;
  readonly children?: readonly ChildSessionLog[];
}

export interface InspectRunInput {
  readonly records: SessionRecords;
  readonly children?: readonly ChildSessionLog[];
}

/** 一次运行的明细。`runId` 在日志里根本没出现时 `inspectRun` 返回 `undefined`。 */
export interface RunDetail {
  readonly runId: string;
  readonly model?: string;
  readonly profileId?: string;
  /** 这一段里开过几轮。**靠位置推断**（design D3），因为轮次留痕不带 `runId`。 */
  readonly turns: number;
  readonly status?: RunStatus;
  readonly steps?: number;
  readonly errorCode?: string;
  readonly interruptedBy?: string;
  /** 工具调用序列，按发起顺序。 */
  readonly toolCalls: readonly RunToolCall[];
  /**
   * **自己烧的**。没有 `run.settled` 时**字段缺席**——「没有数据」不是 0（design D8）。
   */
  readonly ownTokens?: TokenTotals;
  /**
   * **含派出去的**：自己的 + 递归汇总所有子会话的。
   *
   * 两个数字都要给（design D4）。只给后者的话，「这一轮我自己其实没干什么、全是
   * 子代理在跑」这个真实且重要的判断就做不出来了；只给前者则那个数字本身在骗人
   * ——派了三个专家出去的那一轮，大头全在子会话里。
   *
   * 子会话里有谁缺记账时这是个**下界**，届时 `warnings` 里有 `child-unsettled`。
   */
  readonly totalTokens?: TokenTotals;
  readonly children: readonly ChildRunUsage[];
  /** 归属推断遇到的问题。空数组即这一段干干净净。 */
  readonly warnings: readonly RunInspectWarning[];
}

// ── foldSessionReplay ─────────────────────────────────────────────────────

/**
 * 回放里一条条目的类别。
 *
 * 写成转出的常量而不是一串字面量：它会被直接渲染给用户，而**被渲染的枚举必须有一张
 * 全量措辞表**（本 change 的 code review §11.4 就是为这个返工的——`DoctorVerdict`
 * 与 `RunInspectIssue` 当初把英文码拼进了中文句子）。消费者拿它写
 * `Record<ReplayEntryKind, string>`，这边加一档那边编译当场红。
 */
export const REPLAY_ENTRY_KINDS = [
  'session-started',
  'session-forked',
  'system-prompt',
  /** 首个模型请求前冻结的本轮工具清单。 */
  'run-tools',
  'work',
  'user',
  'assistant',
  /** 一次等待裁决的审批请求；参数从同一日志内具有相同 callId 的工具调用关联。 */
  'approval-requested',
  'approval-resolved',
  'compaction-summary',
  /**
   * 一次压缩的**开始与收场**（`compaction.started` / `compaction.finished`）。
   *
   * 它们此前落在逃生舱里，于是诊断页上写着「未知记录类型 compaction.started」——
   * 而它们**不是**未知类型：两者都在协议 v1 里，字段齐全（遮蔽到哪一条、边界被推移
   * 过没有、结局是完成还是失败、失败的原因原文）。逃生舱里那一档的定义是"认不出的
   * 事件类型，含将来新增的"，把两个 core 自己定义的事件放进去是漏了一档，不是逃生。
   *
   * 摆出来的价值很具体：一次压缩的三条记录（开始 → 摘要 → 收场）连起来才回答得了
   * 「这段历史是什么时候、按什么边界、被换成了哪一段摘要」，而那正是用户翻这一页
   * 要找的东西。
   */
  'compaction-lock',
  'subagent-report',
  'member-wakeup',
  'notice',
  /** 配不上任何调用的工具结果。**它必须看得见**，见 `OrphanToolResult`。 */
  'orphan-tool-result',
  /**
   * owner 解释得出来的扩展事件（G2 / U5）。载荷就是转录同一闭集的呈现描述，不是第二套
   * 展示词汇。来源依次是活动 owner 的投影、事件上封存的描述符；都没有才落 `other`。
   */
  'presented',
  /**
   * 上面已知类型都不是的那些（主要是**将来新增的事件类型**与未登记扩展）。
   *
   * 这一档是**逃生舱**，不是垃圾桶：认不出的事件仍然占一条、仍然带着 `seq` 与
   * `eventType`。静默丢掉的话，「分块是一个划分」这条不变式就没人守得住，而缺了
   * 一条的日志与完整的日志在界面上长得一模一样。
   */
  'other',
] as const;
export type ReplayEntryKind = (typeof REPLAY_ENTRY_KINDS)[number];

export interface ReplayEntryBase {
  readonly seq: number;
  /** 事件发生或操作开始时刻；旧日志可能缺失。 */
  readonly at?: number;
  /** 有明确起止边界的操作耗时；点事件与旧日志缺失，消费者不得推算。 */
  readonly durationMs?: number;
}

/**
 * 一次工具调用在回放里的样子。
 *
 * 与 `RunToolCall` 同源（两者都由 `segments.ts` 的 `scanSegment` 扫出来），
 * 只是这一侧多带了入参与结果字数——`memory_search ✓ 312 字`、`Inspect ✓ catalog`
 * 这两栏没有它们就写不出来。
 */
export interface ReplayToolCall {
  readonly callId: string;
  readonly name: string;
  /** 发起这次调用的 `assistant.message` 的日志序号。 */
  readonly seq: number;
  readonly input?: unknown;
  readonly malformedInput?: string;
  /** 结果状态。**缺席 = 这次调用没有结果**——运行被掐在中途，或日志被截断。 */
  readonly outcome?: 'ok' | 'error';
  readonly code?: ToolErrorCode;
  /** 结果正文的原始字数。 */
  readonly outputChars?: number;
  /** 结果正文的有界开头；完整正文很大时不会无界穿过诊断接口。 */
  readonly outputPreview?: string;
  /** `true` 表示 `outputPreview` 只是开头，不能被误认成完整结果。 */
  readonly outputTruncated?: boolean;
  readonly resultSeq?: number;
  /** 工具开始执行的时刻；协议 34 之前的日志缺失。 */
  readonly at?: number;
  /** 工具执行的真实端到端耗时；协议 34 之前的日志缺失。 */
  readonly durationMs?: number;
}

export type ReplayEntry =
  | (ReplayEntryBase & {
      readonly kind: 'session-started';
      readonly sessionId: string;
      readonly cwd?: string;
    })
  | (ReplayEntryBase & {
      readonly kind: 'session-forked';
      readonly parentSessionId: string;
      readonly parentSeq: number;
      readonly seedCount: number;
    })
  | (ReplayEntryBase & {
      readonly kind: 'system-prompt';
      readonly text: string;
      readonly sections?: readonly string[];
      readonly promptHash?: string;
      /** 本轮没有重复落盘，沿用此前已经记录、且本轮仍实际生效的提示词。 */
      readonly inherited?: boolean;
    })
  | (ReplayEntryBase & {
      readonly kind: 'run-tools';
      readonly tools: readonly RunToolDefinition[];
    })
  | (ReplayEntryBase & {
      readonly kind: 'work';
      readonly text: string;
      readonly workIds?: readonly string[];
    })
  | (ReplayEntryBase & {
      readonly kind: 'user';
      readonly text: string;
      /** 附件**条数**。定位符不带出来：回放页显示的是「带了几份」，取正文是另一条路。 */
      readonly attachments: number;
    })
  | (ReplayEntryBase & {
      readonly kind: 'assistant';
      /** 只调工具不说话是常态，故可缺席。 */
      readonly text?: string;
      readonly reasoning?: string;
      readonly toolCalls: readonly ReplayToolCall[];
    })
  | (ReplayEntryBase & {
      readonly kind: 'approval-requested';
      readonly approvalId: string;
      readonly callId: string;
      readonly toolName: string;
      readonly actionSummary: string;
      readonly mode: Extract<SessionEvent, { type: 'approval.requested' }>['mode'];
      readonly modeSource: Extract<SessionEvent, { type: 'approval.requested' }>['modeSource'];
      readonly input?: unknown;
      readonly malformedInput?: string;
    })
  | (ReplayEntryBase & {
      readonly kind: 'approval-resolved';
      readonly approvalId: string;
      readonly auditId: string;
      readonly decision: Extract<SessionEvent, { type: 'approval.resolved' }>['decision'];
      readonly source: Extract<SessionEvent, { type: 'approval.resolved' }>['source'];
      readonly candidateId?: string;
      readonly matchedRuleId?: string;
      readonly matchedRuleIds?: readonly string[];
      readonly actualScope?: Extract<SessionEvent, { type: 'approval.resolved' }>['actualScope'];
      readonly ruleScope?: 'user' | 'workspace' | 'session';
      readonly ruleActive?: boolean;
    })
  | (ReplayEntryBase & {
      readonly kind: 'compaction-summary';
      readonly text: string;
      readonly replacesThroughSeq: number;
      readonly audience?: Readonly<Record<string, string>>;
    })
  | (ReplayEntryBase & {
      readonly kind: 'compaction-lock';
      /** 开始标记还是收场标记。 */
      readonly phase: 'started' | 'finished';
      /** 同一次压缩的两条记录靠它配对。 */
      readonly compactionId: string;
      /** `started`：实际遮蔽到的日志序号（已按工具调用与结果的配对推移过）。 */
      readonly throughSeq?: number;
      /**
       * `started`：调用方给出的候选序号。**与 `throughSeq` 不同即说明边界被推移过**
       * ——那件事本身要看得见，否则"为什么少压了两条"在事后是答不出来的。
       */
      readonly candidateSeq?: number;
      readonly instruction?: string;
      readonly audience?: Readonly<Record<string, string>>;
      /** `finished`：完成 / 失败 / 孤儿锁被回收。 */
      readonly outcome?: 'completed' | 'failed' | 'abandoned';
      /** `finished` 且非 `completed` 时的原因原文。 */
      readonly reason?: string;
      /** `finished` 且完成时，对应摘要事件的日志序号。 */
      readonly summarySeq?: number;
    })
  | (ReplayEntryBase & {
      readonly kind: 'subagent-report';
      readonly text: string;
      readonly subagentId: string;
      readonly status: 'completed' | 'failed' | 'interrupted';
      readonly expert?: string;
    })
  | (ReplayEntryBase & {
      readonly kind: 'member-wakeup';
      readonly text: string;
      readonly member: string;
      readonly workItemId: string;
      readonly status: 'completed' | 'failed' | 'interrupted';
    })
  | (ReplayEntryBase & {
      readonly kind: 'notice';
      readonly level: 'info' | 'warn';
      readonly message: string;
      readonly code?: string;
    })
  | (ReplayEntryBase & {
      readonly kind: 'orphan-tool-result';
      readonly callId: string;
      readonly name: string;
      readonly outcome: 'ok' | 'error';
      readonly code?: ToolErrorCode;
      readonly outputChars: number;
      readonly outputPreview?: string;
      readonly outputTruncated?: boolean;
    })
  | (ReplayEntryBase & {
      readonly kind: 'presented';
      readonly eventType: SessionEventType;
      readonly extType?: string;
      /** 事件 owner 的 pluginKey，由平台填写（解析事件类型或按投影的注册者），插件自报不算。 */
      readonly owner: string;
      readonly display: ExtensionDisplay;
    })
  | (ReplayEntryBase & {
      readonly kind: 'other';
      readonly eventType: SessionEventType;
      /**
       * 扩展事件信封里那个类型（形如 `<pluginId>.<name>`）。**只有 `extension` 那一支有。**
       *
       * 没有它的话，十个能力块落下的每一条在这一页上都长成同一句「未知记录类型
       * extension」——`eventType` 对这一支恒等于字符串 `extension`，而那是信封的名字，
       * 不是那件事的名字。宿主的 `summon.selected` 头注释写着「这条事件的读者是人——
       * 排障的人问『这段对话中途换过人吗』」，而没有这一栏他一条都分不出来。
       *
       * **载荷仍然不带**：core 一个字段都不认识它（那正是逃生舱的定义），
       * 摊开来只会把一份别人的私有结构原样印在这一页上。
       */
      readonly extType?: string;
      /** 扩展显式登记的最小化展示载荷；未登记时缺席，绝不默认复制私有事件正文。 */
      readonly extensionPayload?: Readonly<Record<string, unknown>> | undefined;
    });

/** owner 只提供事件自身的展示语义；日志序号、时刻与耗时始终由平台信封补齐。 */
export type ReplayEntryContent = ReplayEntry extends infer Entry
  ? Entry extends ReplayEntry
    ? Omit<Entry, keyof ReplayEntryBase>
    : never
  : never;

/**
 * 一次运行在回放里的样子。**主分组是运行，不是轮次**——日常说的「一轮对话」
 * 对应的是一次运行（用户发一句话 → agent 跑到底），而 `topos.turn.*` 编号的那个
 * 「轮次」是运行**内部**的循环步，只作为 `turns` 显示。
 *
 * ## 一块比 `inspectRun` 的段多一道缝
 *
 * `entries` 覆盖的是**从上一块结束之后到这次 `run.settled` 为止**，比
 * `segments.ts` 划的那一段往前多含一道缝。理由是实测的写入顺序：`composition/agent.ts`
 * 的 `start()` 里 `recordLocation` / `recordPrompt` 排在 `recordRunModel` **前面**，
 * 于是 `session.started` 与 `system.prompt` 落在 `run.model` 之前——按段严格切的话，
 * **每一次运行前面都会挂一块「没有运行标记」的碎片**，而那两条事实上就是这次运行写的。
 * 系统提示词是唯一允许跨块重复引用的条目：相同指纹不会逐轮重复落盘，但诊断页必须
 * 让每次运行都展示当时实际生效的那一份。重复引用带 `inherited: true`，原日志序号不改。
 *
 * **数字不受这道缝影响**：`turns` 只数段内的轮次留痕，因此它与 `inspectRun` 给出的
 * 是同一个值（用例钉着这一条）。缝里真出现轮次留痕时，它会以一条 `notice` 条目的形式
 * 露在界面上，而不是被悄悄计进步数——那是日志坏了的证据，不该被数字吸收掉。
 */
export interface SessionReplayRun {
  /**
   * 缺席即这一块**既没有 `run.model` 也没有 `run.settled`**：整份日志早于运行记账
   * （老日志），或末尾还剩下一截没有下一次运行。
   */
  readonly runId?: string;
  /** 缺席即这一块没有 `run.model`（宿主只递了后半截，或老日志）。 */
  readonly model?: string;
  readonly profileId?: string;
  /** 收场状态。**缺席 = 没有 `run.settled`**：还在跑、被掐在中途，或老日志。 */
  readonly status?: RunStatus;
  /** 发起过几次模型请求。 */
  readonly steps?: number;
  /** 错误码，**不是文案**。归因据它分流（`@topos/doctor` 的 `attributeRunFailure`）。 */
  readonly errorCode?: string;
  readonly interruptedBy?: string;
  /** 这一块的**段内**开过几轮（`topos.turn.started` 的条数）。 */
  readonly turns: number;
  /**
   * 这次运行**自己烧的**。缺席即没有记账——「没有数据」不是 0（design D8）。
   *
   * **不含派出去的**：子会话的日志得先读上来，而折叠不碰 IO。那个数字问 `run.inspect`
   * （`RunDetail.totalTokens`，design D4）。
   */
  readonly tokens?: TokenTotals;
  /** 墙钟耗时，取自 `run.settled.usage.wallMs`——**不是从两条留痕的 `at` 相减推的**。 */
  readonly durationMs?: number;
  /** 块内最早 / 最晚的 `at`。两者都可能缺席（那一块一条带时刻的记录都没有）。 */
  readonly startedAt?: number;
  readonly endedAt?: number;
  /** 按日志顺序。运行边界那两条与段内的轮次留痕不占条目（它们已经进了上面的字段）。 */
  readonly entries: readonly ReplayEntry[];
  /**
   * 归属推断遇到的问题，**与 `inspectRun` 共用同一个闭集**（`RUN_INSPECT_ISSUES`）
   * ——同一件事在两个页面上叫两个名字，是最没有必要的那种分叉。
   *
   * 只可能出现三种：`unsettled`（有 `run.model` 而没有 `run.settled`）、`reopened`、
   * `overlapping`。`child-unsettled` 属于 `run.inspect` 那一侧，回放不读子会话。
   */
  readonly warnings: readonly RunInspectWarning[];
}

/**
 * 一条会话日志摊成它的每一次运行（`topos-observability` design D3 / D6）。
 *
 * **纯折叠、零 IO**：签名只吃事件数组。理由与 `foldStats` 一字不差——折叠一旦和文件
 * 遍历长在一起，真正有内容的判断就只能靠造临时目录树来测，而那种用例算错了照样绿。
 */
export interface SessionReplay {
  /**
   * 日志里的记录条数。
   *
   * 摆在这里是给消费者一个**对账口**：分块是一个**划分**而不是一次过滤，每一条记录
   * 要么成了条目、要么是运行边界、要么是被计进 `turns` 的轮次留痕。少了什么的日志与
   * 完整的日志在界面上长得一模一样，所以这个数字必须能被拿去核。
   */
  readonly events: number;
  /** 按日志顺序。**没有一条记录落在所有块之外。** */
  readonly runs: readonly SessionReplayRun[];
}
