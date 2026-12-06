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
import type {
  ExtensionEvent,
  ModelVisibleEvent,
  SessionId,
  ToolCallRecord,
} from '../session/types.js';
import type { Tool, ToolContext, ToolResult } from '../tools/types.js';

import type { ToolFailureClass } from './failure.js';

/** 一次工具调用的完整结局。**每一项都带 `callId`**——并行执行下这是唯一的分组依据。 */
export interface ToolCallOutcome {
  readonly callId: string;
  readonly name: string;
  readonly kind: ToolKind;
  readonly status: ToolStatus;
  readonly result: ToolResult;
  /** 正文说明及必要信封也无法容纳；完整记录结果后必须停止请求。 */
  readonly outputBudgetExceeded?: boolean | undefined;
  /** 失败分类（design D3 三类表）。成功、被拒、被取消时缺省。 */
  readonly failure: ToolFailureClass | undefined;
  /** 触发过审批时的裁决。**执行用的参数就是它的 `input`**。 */
  readonly approval: ApprovalOutcome | undefined;
  readonly startedAt: number;
  readonly durationMs: number;
}

/**
 * 认领得到的一条输入：核心模型可见事件，或**封存了模型投影的扩展事件**（插件经认领源交出的
 * 输入，例如成员收场的唤醒通知；投影只读事件自身封存的那一份，见 `session/model-visible.ts`）。
 */
export type ClaimedEvent = ModelVisibleEvent | ExtensionEvent;

/** 一次认领：这一步要追加进日志、随后进入模型历史的事件。空数组即「空认领」。 */
export interface StepClaim {
  readonly inputs: readonly ClaimedEvent[];
}

/** 认领源。返回空数组表示"当前没有新输入"。 */
export type ClaimSource = () => readonly ClaimedEvent[] | Promise<readonly ClaimedEvent[]>;

/**
 * 插话源：运行进行中交上来、要并进**当前这一轮**的输入。
 *
 * 与 {@link ClaimSource} 的区别在时机：认领源只在一步不再欠工具结果时才问，插话源在**每一次
 * 模型调用之前**都问——包括刚交回工具结果、紧接着还要再调一次模型的那一步。工具调用进行中
 * 不问：插话等当前工具结束、结果落盘之后才进历史，模型看到的顺序是「工具结果 → 插话」。
 * 返回空数组即此刻没有插话。
 */
export type SteerSource = () =>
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
 * 少了这一行，一次真实的历史缺口在会话日志里没有任何痕迹。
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

/**
 * core 自带工具的粗粒度类别。
 *
 * 扩展工具由所有者在 `Tool.kind` 上自描述；core 不得按插件工具名维护第二份注册表。
 * `ToolKind` 仍是冻结的协议词汇，因为类别会进入只追加的会话事实。
 */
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
  ask_user: 'ask',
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

/**
 * 延迟加载（`openspec/changes/topos-deferred-capabilities`）：广告给模型的工具表是全集的可变子集。
 *
 * 缺省即全部广告，行为与今天逐字相同。循环不认识「组」：它只知道一开始广告哪些名字、
 * 一次结局之后该再广告哪些名字、以及一个在全集里却尚未广告的名字该怎么回绝。
 */
export interface LoopToolDeferral {
  /** 第一步广告的工具名（全集的子集）。 */
  readonly advertised: readonly string[];
  /**
   * 这次结局之后应当广告的工具名；返回已广告的名字无副作用。`input` 是这次调用模型给的入参
   * ——同一步里几次展开各自点名了什么，只有入参说得清（执行顺序不等于调用顺序）。
   */
  advertise(outcome: ToolCallOutcome, input: unknown): readonly string[];
  /** 全集里有、尚未广告的工具被调用时回给模型的话；`undefined` 即按未知工具处理。 */
  refusal(name: string): string | undefined;
}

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
  /** 插话源（{@link SteerSource}）。不给即这一轮不收插话。 */
  readonly steer?: SteerSource | undefined;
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
  readonly budgetMs?: number | undefined;
  readonly maxToolFailures?: number | undefined;
  /** 「跑了但没跑完」那一档的预算（超时）。缺省 `DEFAULT_MAX_RETRYABLE_FAILURES`。 */
  readonly maxRetryableFailures?: number | undefined;
  /** 缓存断点②的内容（扩展清单一类**会话内不变**的元数据）。 */
  readonly metadata?: readonly string[] | undefined;
  readonly maxOutputTokens?: number | undefined;
  readonly contextWindowTokens?: number | undefined;
  readonly temperature?: number | undefined;
  readonly topP?: number | undefined;
  readonly thinking?: import('../protocol/thinking.js').ThinkingRequest;
  readonly invariant?: InvariantOptions | undefined;
  /** 历史图内联的总字节预算（`inline-media.ts`）。缺省 16 MiB。 */
  readonly inlineImageBudgetBytes?: number | undefined;
  readonly kindOf?: ToolKindResolver | undefined;
  readonly now?: (() => number) | undefined;
  /** 不给即全部工具从第一步起广告。 */
  readonly toolDeferral?: LoopToolDeferral | undefined;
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
