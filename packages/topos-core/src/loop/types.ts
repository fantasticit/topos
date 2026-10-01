/**
 * 循环层的词汇表（design D1 / D9）。
 *
 * 两个词在本模块里有精确且**不同**的含义，混用会让整段代码读不懂：
 *
 *  - **step（步）** = 一次模型请求 + 它调用的工具。
 *  - **turn（轮次）** = 零个或多个步；在第一次输入被认领前开启，在无所欠时关闭。
 *
 * `maxTurns` 这个名字是从协议与 `resolveRunStop` 继承来的，但它计的是**步**
 * （即模型请求次数，与 `Usage.turns` 是同一个计数器）。理由很实在：一次运行通常
 * 只有一个 turn（一次用户输入 → 干完为止），拿 turn 数当预算等于没有预算，
 * 而失控的运行恰恰表现为一个 turn 里无休止地请求模型。这处命名与语义的错位
 * 来自上游 design，未擅自改名——改名会让协议与本层对不上。
 */
import type { RunStopReason } from '../model/result.js';
import type { ModelClient } from '../model/client.js';
import type {
  AgentEvent,
  RunStatus,
  ToolKind,
  ToolStatus,
  ToposError,
  Usage,
} from '../protocol/events.js';
import type { EventBus } from '../registry/events.js';
import type { ApprovalGate, ApprovalOutcome } from '../security/types.js';
import type { InvariantOptions } from '../session/invariant.js';
import type { SessionLog } from '../session/log.js';
import type { ModelVisibleEvent, SessionId, ToolCallRecord } from '../session/types.js';
import type { Tool, ToolContext, ToolResult } from '../tools/types.js';

import type { ToolFailureClass } from './failure.js';

/** 一次工具调用的完整结局。**每一项都带 `callId`**——并行执行下这是唯一的分组依据。 */
export interface ToolCallOutcome {
  readonly callId: string;
  readonly name: string;
  readonly kind: ToolKind;
  readonly status: ToolStatus;
  readonly result: ToolResult;
  /** 失败分类（design D3 三类表）。成功、被拒、被取消时缺省。 */
  readonly failure: ToolFailureClass | undefined;
  /** 触发过审批时的裁决。**执行用的参数就是它的 `input`**。 */
  readonly approval: ApprovalOutcome | undefined;
  readonly startedAt: number;
  readonly durationMs: number;
}

/** 一次认领：这一步要追加进日志、随后进入模型历史的事件。空数组即「空认领」。 */
export interface StepClaim {
  readonly inputs: readonly ModelVisibleEvent[];
}

/** 认领源。返回空数组表示"当前没有新输入"。 */
export type ClaimSource = () =>
  readonly ModelVisibleEvent[] | Promise<readonly ModelVisibleEvent[]>;

export const TURN_OUTCOMES = [
  /** 正常跑完了若干步。 */
  'completed',
  /** 首次认领为空——**仍然是一个持久轮次**。 */
  'empty',
  /** 被 `agent/pre-step` 拦截器拒绝——**同样是一个持久轮次**。 */
  'rejected',
  /** 预算耗尽、工具无法执行或运行被中止，轮次提前收摊。 */
  'stopped',
] as const;
export type TurnOutcome = (typeof TURN_OUTCOMES)[number];

export interface TurnRecord {
  readonly index: number;
  /** 本轮实际发起了几次模型请求。空轮次与被拒轮次为 0。 */
  readonly steps: number;
  readonly outcome: TurnOutcome;
  readonly reason: string | undefined;
}

/**
 * 会话日志里的轮次留痕（记账事件，模型看不到）。
 *
 * 借 `session.notice` 承载而非新增一种会话事件类型：新增类型要动 `src/session/`，
 * 而模型可见性、投影规则、不变量全挂在那套类型上——为了记一条"这一轮开始了"
 * 去动它，代价与风险都不成比例。`code` 是结构化的，消费者据它分流，不必匹配文案。
 */
export const TURN_NOTICE_CODES = {
  started: 'topos.turn.started',
  ended: 'topos.turn.ended',
  empty: 'topos.turn.empty',
  rejected: 'topos.turn.rejected',
} as const;

/**
 * 降级留痕（design D2：日志与遥测都要留痕；遥测那一半在 `model/client.ts`）。
 *
 * `history` 是「砍掉一半历史重发」那一次。它与另外两条不是同一量级的事：
 * 前两条改的是**怎么发**（流式还是整块、带不带缓存字段），它改的是**发什么**。
 * 少了这一行，一次真实的记忆缺口在会话日志里没有任何痕迹。
 */
export const DEGRADATION_NOTICE_CODES = {
  streaming: 'topos.model.stream-degraded',
  cache: 'topos.model.cache-degraded',
  history: 'topos.model.history-trimmed',
} as const;

/**
 * 「这次运行的收场记录没能写进日志」的留痕码。
 *
 * 收场记录写失败**不许把终态吞掉**：一个写不进去的日志比界面崩了更没有理由让运行
 * 永远不结束（见本层「恰好一个终态」那条铁律）。但也不许静默——记账整条消失而
 * 没有任何痕迹，正是这次增补要治的病本身。
 */
export const RUN_SETTLED_FAILED_NOTICE_CODE = 'topos.run.settled-record-failed';

/**
 * 「端点回了一个认不出的终止原因」的日志留痕码。
 *
 * 严格性体现在**如实报告收到了什么**而不是拒绝继续：运行照常收尾（终态
 * `unknown_stop`），端点原样回的那个字符串进这条留痕，事后才答得出
 * 「到底收到了什么」。
 */
export const UNKNOWN_STOP_NOTICE_CODE = 'topos.model.stop-reason-unknown';

export interface LoopRunResult {
  readonly status: RunStatus;
  readonly reason: RunStopReason;
  /**
   * 端点原样回的终止原因，`status === 'unknown_stop'` 时非空。
   *
   * 状态与原因都只说得出「本端不认识它」，唯有这个字段说得出**它是什么**——
   * 少了它，宿主除了重跑一遍别无排查手段。
   */
  readonly rawStopReason: string | undefined;
  readonly usage: Usage;
  /** 发起过几次模型请求。 */
  readonly steps: number;
  readonly turns: readonly TurnRecord[];
  readonly error: ToposError | undefined;
  readonly toolOutcomes: readonly ToolCallOutcome[];
}

/** 工具的粗粒度类别。协议层的 `ToolKind` 决定宿主怎么渲染，这里给出默认映射。 */
export const DEFAULT_TOOL_KINDS: Readonly<Record<string, ToolKind>> = {
  Read: 'read',
  Write: 'write',
  Edit: 'write',
  Glob: 'search',
  Grep: 'search',
  Bash: 'exec',
  /*
   * Windows 上命令工具叫 `PowerShell`（`topos-windows-runnable` D-W1）。
   *
   * **漏掉它的代价比界面图标大**：这个类别会随 `tool.started` / `tool.finished`
   * 进只追加的会话日志，而结束事件重复携带它正是为了让断线后接入的消费者不必
   * 回溯。漏掉就等于往日志里写一条**错的事实**，事后改实现也改不回已录的会话。
   */
  PowerShell: 'exec',
  Skill: 'skill',
  ask_user: 'ask',
  /**
   * 产物四件套。类别说的是**效果**，不是名字：
   *
   *  - `artifact_read` 归 `write`，因为它做的事是往工作区里落一个文件——
   *    界面据类别选图标与危险度提示，把它画成一次读取会让"取回覆盖了同名文件"
   *    这种事看起来毫无风险；
   *  - `artifact_publish` 同理，而且更重：它既往工作区的交付目录落一个文件，
   *    又把那份内容写进资料库，且写完不可变；
   *  - `artifact_draft` 就是一次工作区写入，与 `Write` 同类——只是落点由运行时定。
   *
   * 不登记的话它们一律落到 `other`，界面上只剩一个通用圆点——而这恰恰是
   * 交付面最该被人一眼认出来的那几行。
   */
  artifact_draft: 'write',
  artifact_publish: 'write',
  artifact_search: 'search',
  artifact_read: 'write',
  /**
   * 回读溢出内容：类别按**效果**归 `read`——它只从对象库取字节进上下文，
   * 不碰工作区文件。与 `artifact_read` 归 `write` 恰成对照：后者会往工作区落文件。
   */
  blob_read: 'read',
  /**
   * 工作项三件套。类别按**效果**归：建项与改项都在写状态（界面据此选图标与危险度提示），
   * 查询归 `search`。把它们一律丢给 `other` 的话，交付面上最该被一眼认出来的那几行
   * 会变成一串没有区别的通用圆点。
   */
  work_create: 'write',
  work_update: 'write',
  work_query: 'search',
  /**
   * 豁免归 `write`，与 `work_update` 同类：它改的是树上的状态。**不单设一个类别**——
   * 类别只决定界面画一行时用什么图标，而"这是一次解除硬约束的决定"这件事的呈现载体是
   * 视图上的豁免标记与那条必填理由，不是工具类别。
   */
  work_waive: 'write',
  /**
   * 派出与等待。**归 `other` 而不是 `exec`**：类别决定界面怎么画一行，
   * 而子代理不是"跑了个命令"——它是一条会持续一段时间、有自己层级的分支。
   * 硬塞进 `exec` 会让它和一次 `Bash` 长得一样，而两者的呈现需求完全不同。
   *
   * 这里从前还有第三条——那件「向已派出的专家追问」的工具，它随那件工具一起删掉了
   * （理由写在提供这些工具的那个插件包的工具面文件头上）。留一条永远不会出现的名字
   * 不会出错，但会让下一个读这张表的人以为那件工具还在。
   *
   * **本行不许出现那个工具的英文名**：本文件在「循环层不许认识各能力块」那道源码
   * 扫描的覆盖面里，唯一放行的形态是下面那种 `名字: '类别',` 的条目行
   * （`test/loop/scope.test.ts`）。注释里写一次英文名，那道门禁当场红。
   */
  subagent_start: 'other',
  subagent_wait: 'other',
  /**
   * 列举可派的专家。**归 `read` 而不是跟着上面两个走**：按**效果**归类是这张表的规矩，
   * 而它只读一份清单，既不起执行分支也不改任何状态。
   */
  subagent_experts: 'read',
  /**
   * 流程与黑板。`workflow_load` / `blackboard_read` 是读，`workflow_start` 写出一棵
   * 子树、`blackboard_write` 往共享账上追加一条——按**效果**归类，与名字无关。
   */
  workflow_load: 'read',
  workflow_start: 'write',
  blackboard_read: 'read',
  blackboard_write: 'write',
};

export type ToolKindResolver = (name: string) => ToolKind;

export const defaultToolKind: ToolKindResolver = (name) => DEFAULT_TOOL_KINDS[name] ?? 'other';

export type AgentEventSink = (event: AgentEvent) => void;

/**
 * 缺省轮数预算。**库的缺省要保守**：任何嵌入方都继承它，而库不知道自己被装在
 * 什么场景里——一个跑飞的循环按这个数计费。
 *
 * 两个宿主都不依赖它：命令行与桌面宿主各自显式给 3000（`DEFAULT_TURN_BUDGET`），
 * 理由写在它们自己那儿——"这次部署愿意烧多少轮"是部署决定，与沙箱模式、
 * `fillUsage` 同一条规矩。曾经这里是 1000，那是**替所有嵌入方**做了那个决定，
 * 而没有任何一处论证过为什么。
 */
export const DEFAULT_MAX_TURNS = 20;

/**
 * 缺省失败预算：**只计** `ran-and-failed` 那一类（design D3）。
 *
 * 有这个数是因为「命令真跑了还失败」重复走同一条路的收益迅速趋近于零，
 * 而没有刹车时它会一直烧到轮数预算耗尽，最后以一个看不出根因的「最大轮数」收场。
 */
export const DEFAULT_MAX_TOOL_FAILURES = 12;

/**
 * 缺省**重试预算**：只计 `ran-but-retryable`（今天只有墙钟超时一个码）。
 *
 * 与上面那份是两份独立的预算，不是一份的两种算法——两者刹车的松紧本来就该不同
 * （理由在 `failure.ts` 那张分类表的表头）。
 *
 * 取 8 而不是跟着 12 走：这一档计的是**墙钟**。命令工具的缺省超时是两分钟，
 * 8 次撞满即约十六分钟白等——作为"这条路是不是根本走不通"的判据已经足够，
 * 再宽下去，用户看到的就是一次长久无声的运行。
 *
 * 与轮数预算同一条规矩：**库的缺省保守，部署自己调**。宿主要跑长任务就把它调大，
 * 而那是部署决定，不该由库替所有嵌入方做。
 */
export const DEFAULT_MAX_RETRYABLE_FAILURES = 8;

export interface LoopRunOptions {
  readonly runId: string;
  /** 会话日志。模型历史**只**从它投影，本层不接受外部传进来的消息数组。 */
  readonly log: SessionLog;
  readonly model: ModelClient;
  /** 端点上的模型名，原样透传给传输层。 */
  readonly modelName: string;
  readonly tools?: readonly Tool[] | undefined;
  readonly toolContext?: ToolContext | undefined;
  /** 本次运行的起始输入。与 `claim` 二选一或并用（`input` 只在第一次认领时给出）。 */
  readonly input?: readonly ModelVisibleEvent[] | undefined;
  readonly claim?: ClaimSource | undefined;
  readonly events?: AgentEventSink | undefined;
  /** 拦截点的事件总线。不给即四个拦截点全部走默认处理。 */
  readonly bus?: EventBus | undefined;
  readonly gate?: ApprovalGate | undefined;
  readonly signal?: AbortSignal | undefined;
  /**
   * 运行终态之前的统一收尾点。
   *
   * 派生执行体可以比主模型循环晚收场；这一步完成之前发 `run.finished`
   * 或写 `run.settled`，就会把一次仍在执行的任务记成已完成。不给即无需额外收尾。
   */
  readonly settle?: (() => Promise<void>) | undefined;
  readonly maxTurns?: number | undefined;
  readonly maxToolFailures?: number | undefined;
  /** 「跑了但没跑完」那一档的预算（超时）。缺省 `DEFAULT_MAX_RETRYABLE_FAILURES`。 */
  readonly maxRetryableFailures?: number | undefined;
  /** 缓存断点②的内容（技能清单一类**会话内不变**的元数据）。 */
  readonly metadata?: readonly string[] | undefined;
  readonly maxOutputTokens?: number | undefined;
  readonly temperature?: number | undefined;
  readonly topP?: number | undefined;
  readonly thinking?: import('../protocol/thinking.js').ThinkingRequest;
  readonly invariant?: InvariantOptions | undefined;
  readonly kindOf?: ToolKindResolver | undefined;
  readonly now?: (() => number) | undefined;
}

export type {
  AgentEvent,
  ApprovalGate,
  ModelVisibleEvent,
  RunStatus,
  RunStopReason,
  SessionId,
  Tool,
  ToolCallRecord,
  ToolResult,
  ToposError,
  Usage,
};
