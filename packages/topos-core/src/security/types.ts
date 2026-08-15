/**
 * 审批面的词汇表（design D7）。
 *
 * 三条贯穿本模块的取舍，写在这里是因为它们决定了下面每一个类型的形状：
 *
 *  1. **「不可用」不是「拒绝」。** 前者说的是"没有可用的应答通道"，后者说的是
 *     "问了，被否了"。把两者合并，无人值守环境就永远表现得像被人否决，
 *     调用方也就无从选择"挂起等人"或"按部署策略放行"这类策略（协议层的
 *     `ApprovalDecision` 已经把这条分开，本模块只是不许把它合回去）。
 *  2. **两条路径的降级方向相反，但相反到"可逆"为止。** 权限审批超时、通道故障一律
 *     fail-closed；用户提问问不到人时可以"按合理默认继续"——**只对可逆或低风险的选择**。
 *     不对称的理由是代价不对称：少问一次问题最多让答案变差，少拦一次越权则是一个洞。
 *     可这条理由在**不可逆**的动作上不成立：删除、覆盖、对外发送一旦按默认做下去，
 *     "答案变差"就等同于"没有退路"。因此提问侧的宽容自带一条例外条款
 *     （见 `ask.ts` 的 `decisionRule`），两条路径的谨慎程度在那里重新对齐。
 *  3. **审批时呈现给用户的那份参数，就是执行时用的那份。** 因此 `input` 在
 *     `authorize()` 里被**快照并冻结**，此后无论谁改原对象都影响不到它——
 *     "批准与执行之间参数被替换"是审批机制最经典的一个绕过。
 */
import type {
  ApprovalDecision,
  BoundaryViolation,
  InputChoice,
  InputRequest,
  PermissionReply,
  PermissionRequest,
} from '../protocol/requests.js';

/**
 * 裁决的**成因**。
 *
 * 与 `ApprovalDecision`（结局）分成两条轴：结局回答"放不放行"，成因回答"为什么"。
 * 合成一条轴就必须在"超时导致的拒绝"和"用户按下的拒绝"之间二选一——
 * 而它们对宿主的意义完全不同（前者该提示用户回来看一眼，后者不该）。
 */
export const APPROVAL_CAUSES = [
  /** 这次调用压根没穿越任何边界，无需审批。 */
  'not-required',
  'answered',
  /** 宿主没有提供权限应答通道。 */
  'no-channel',
  'timeout',
  /** 请求没能送达（通道抛错）。**权限路径下仍是拒绝**。 */
  'send-failed',
  'aborted',
  /** 应答回填的审批标识与本次不符——串台的应答绝不放行。 */
  'mismatched',
] as const;
export type ApprovalCause = (typeof APPROVAL_CAUSES)[number];

/** 被审批的对象：一次具体的工具调用。 */
export interface ApprovalSubject {
  readonly callId: string;
  readonly toolName: string;
  readonly input: unknown;
}

/**
 * 应答方拿到的上下文。
 *
 * `input` 是**冻结后的快照**，也就是"呈现给用户看的那份参数"；
 * `ApprovalOutcome.input` 与它是同一个引用，执行时用的正是它。
 * 这条同一性是「批准后不重新解析参数」的实现方式，也是它的验收点。
 */
export interface ApprovalContext {
  readonly approvalId: string;
  readonly callId: string;
  readonly toolName: string;
  readonly input: unknown;
  readonly signal: AbortSignal | undefined;
}

/**
 * 权限应答。允许回填 `approvalId`：回填了就必须对得上，
 * 对不上一律判拒绝——一个串台的"同意"比没有审批更危险。
 */
export interface PermissionAnswer extends PermissionReply {
  readonly approvalId?: string;
}

export type PermissionResponder = (
  request: PermissionRequest,
  context: ApprovalContext,
) => Promise<PermissionAnswer>;

export interface ApprovalOutcome {
  readonly approvalId: string;
  readonly callId: string;
  readonly toolName: string;
  readonly decision: ApprovalDecision;
  readonly cause: ApprovalCause;
  /** 审批时冻结的参数快照。**执行必须用它**，不得回头去读原始调用。 */
  readonly input: unknown;
  /** 可读原因，作为拒绝时回给模型的工具结果正文。 */
  readonly reason: string;
  readonly violation: BoundaryViolation | undefined;
}

/**
 * 边界判定。返回 `undefined` 即本次调用没有穿越任何需要人过目的边界。
 *
 * **缺省是"没有边界判定器就没有审批"**，而不是"没有判定器就一律拦下"：
 * 边界的定义是部署方的事（哪些路径算越界、出网算不算），库替它猜一个默认值，
 * 结果要么是所有部署都被无意义的弹窗淹没，要么是所有部署都以为自己受保护。
 */
export type BoundaryGuard = (subject: ApprovalSubject) => BoundaryViolation | undefined;

export interface ApprovalGate {
  /** 走一次完整的审批：判边界 → 冻结参数 → 问 → 归档裁决。 */
  authorize(subject: ApprovalSubject): Promise<ApprovalOutcome>;
  /** 已作出的全部裁决，按发生顺序。「审批不跨调用复用」由它可证。 */
  readonly decisions: readonly ApprovalOutcome[];
}

// ── 提问侧 ────────────────────────────────────────────────────────────────

/** 提问的结局。与审批的四态刻意**不**共用一套：两条路径的降级方向相反。 */
export const ASK_OUTCOMES = ['answered', 'unanswered', 'cancelled', 'unavailable'] as const;
export type AskOutcome = (typeof ASK_OUTCOMES)[number];

/**
 * 提问的**成因**。与 `AskOutcome` 分成两条轴，理由同审批侧：
 * 结局回答"拿到回答了没有"，成因回答"为什么没拿到"。
 *
 * 合成一条轴就必须在「超时」与「通道故障」之间二选一——而这两者对模型下一句话的
 * 意义完全不同：**超时意味着用户看见了问题却没回，通道故障意味着用户根本没看见**。
 * 前者可以说"你没回我"，后者只能说"我没能问到你"，说反了就是在向用户撒谎。
 * 结局轴不必跟着分裂：对"该不该动手"而言，这几种都只是同一件事——没拿到确认。
 */
export const ASK_CAUSES = [
  'answered',
  /** 用户答了，但答的是空白——**等同于没给信息**，不得当成"用户说随便"。 */
  'blank',
  /** 提问已送达，用户在时限内没有回答。 */
  'timeout',
  /** 请求没能送达（通道抛错）：用户没有看到这个问题。 */
  'send-failed',
  /** 应答方声明当前环境没有可用的提问通道：这个问题没有送达任何人。 */
  'no-channel',
  /** 用户看到了问题并主动关掉了它。 */
  'cancelled',
  /** 运行被中止，提问随之收场。 */
  'aborted',
] as const;
export type AskCause = (typeof ASK_CAUSES)[number];

export interface AskResult {
  readonly outcome: AskOutcome;
  readonly cause: AskCause;
  readonly value: string | undefined;
  readonly choiceId: string | undefined;
}

export type InputResponder = (
  request: InputRequest,
  context: { readonly signal: AbortSignal | undefined },
) => Promise<{
  readonly outcome: 'answered' | 'cancelled' | 'unavailable';
  readonly value?: string;
  readonly choiceId?: string;
}>;

export type { ApprovalDecision, BoundaryViolation, InputChoice, InputRequest, PermissionRequest };
