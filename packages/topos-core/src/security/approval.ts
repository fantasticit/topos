/**
 * 权限审批闸门（design D6 / D7）。
 *
 * 它只回答一个问题：**这次工具调用可不可以执行**。四种结局、成因单列，
 * 而所有"拿不准"的情形一律落在不放行那一侧：
 *
 * | 情形 | 结局 | 为什么 |
 * |---|---|---|
 * | 没穿越边界 | `allowed-once` / `not-required` | 本就无需过问 |
 * | 用户同意 | `allowed-once` / `answered` | —— |
 * | 用户否决 | `rejected` / `answered` | —— |
 * | 用户取消 | `cancelled` / `answered` | 与否决分开：取消常常只是关掉了弹窗 |
 * | 没有应答通道 | `unavailable` / `no-channel` | **不是拒绝**，调用方可另行处置 |
 * | 超时 | `rejected` / `timeout` | 无人应答绝不等于默许 |
 * | 通道抛错 | `rejected` / `send-failed` | 请求发不出去时**不得**宽容放行 |
 * | 运行被中止 | `cancelled` / `aborted` | 中止不是否决 |
 * | 应答串台 | `rejected` / `mismatched` | 一个对不上号的"同意"比没有审批更危险 |
 *
 * 「超时判拒绝」与「通道故障判拒绝」看起来都能用 `unavailable` 表达，但**不能**：
 * `unavailable` 的语义是"没有可用通道"，宿主完全可能对它采取比拒绝宽松的策略
 * （例如在受信 CI 里按配置放行）。通道存在却答不上来时给出 `unavailable`，
 * 等于把那条宽松策略偷偷接到了一个失败的通道上。
 */
import type { ApprovalDecision, PermissionRequest } from '../protocol/requests.js';

import { defaultTimeoutSeam, settleWithin, type TimeoutSeam } from './deadline.js';
import type {
  ApprovalCause,
  ApprovalContext,
  ApprovalGate,
  ApprovalOutcome,
  ApprovalSubject,
  BoundaryGuard,
  PermissionAnswer,
  PermissionResponder,
} from './types.js';

/** 五分钟。够人从别的窗口切回来，又不至于让一次无人值守的运行挂到天亮。 */
export const DEFAULT_APPROVAL_TIMEOUT_MS = 300_000;

export interface ApprovalGateOptions {
  /** 边界判定器。不给即没有任何调用需要审批（见 `BoundaryGuard` 的说明）。 */
  readonly guard?: BoundaryGuard | undefined;
  /** 宿主的权限应答通道。**不给即结局为「不可用」**，而不是「拒绝」。 */
  readonly permission?: PermissionResponder | undefined;
  /** `<= 0` 表示不设超时。缺省 `DEFAULT_APPROVAL_TIMEOUT_MS`。 */
  readonly timeoutMs?: number | undefined;
  readonly timer?: TimeoutSeam | undefined;
  readonly signal?: AbortSignal | undefined;
  /** 审批标识的来源，注入以便测试确定复现。 */
  readonly ids?: (() => string) | undefined;
}

/** 冻结到底。冻结的是**克隆**，因此调用方之后怎么改原对象都影响不到它。 */
function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  for (const nested of Object.values(value as Record<string, unknown>)) {
    deepFreeze(nested);
  }
  return Object.freeze(value);
}

/**
 * 参数快照。
 *
 * 克隆失败（入参里有函数、句柄之类不可结构化克隆的东西）时退回**原地冻结**：
 * 拿不到独立副本也好过让审批面前的参数保持可写。这一步不抛错——一次因为
 * 参数形状古怪而失败的审批，会把"审批"变成"某些调用不受审批约束"。
 */
function snapshotInput(input: unknown): unknown {
  if (input === null || typeof input !== 'object') {
    return input;
  }
  try {
    return deepFreeze(structuredClone(input));
  } catch {
    return deepFreeze(input);
  }
}

interface Verdict {
  readonly decision: ApprovalDecision;
  readonly cause: ApprovalCause;
  readonly reason: string;
}

const TIMED_OUT: Verdict = {
  decision: 'rejected',
  cause: 'timeout',
  reason: '权限审批在时限内没有得到应答，按拒绝处理：无人应答不等于默许。',
};

const SEND_FAILED: Verdict = {
  decision: 'rejected',
  cause: 'send-failed',
  reason: '权限审批请求未能送达（应答通道故障），按拒绝处理：发不出去的审批不得放行。',
};

const ABORTED: Verdict = {
  decision: 'cancelled',
  cause: 'aborted',
  reason: '运行已被中止，本次权限审批随之取消，被审批的操作未执行。',
};

const NO_CHANNEL: Verdict = {
  decision: 'unavailable',
  cause: 'no-channel',
  reason:
    '当前环境没有可用的权限应答通道，本次调用未获授权因而未执行。' +
    '这不是「用户拒绝」：调用方可以对二者采取不同策略。',
};

const MISMATCHED: Verdict = {
  decision: 'rejected',
  cause: 'mismatched',
  reason: '收到的应答绑定的是另一次审批，按拒绝处理：对不上号的同意不予采信。',
};

/** 用户确实答了话时的裁决。取消与拒绝分开——取消常常只是关掉了弹窗。 */
function answeredVerdict(answer: PermissionAnswer): Verdict {
  const reason =
    answer.reason ??
    {
      'allowed-once': '用户本次允许该操作。',
      rejected: '用户拒绝了该操作。请换一种不触碰该边界的做法，或向用户说明为什么必须如此。',
      cancelled: '用户取消了本次审批，该操作未执行。',
      unavailable: '应答方声明没有可用的应答通道。',
    }[answer.decision];
  return { decision: answer.decision, cause: 'answered', reason };
}

function outcomeOf(
  context: ApprovalContext,
  verdict: Verdict,
  violation: ApprovalOutcome['violation'],
): ApprovalOutcome {
  return {
    approvalId: context.approvalId,
    callId: context.callId,
    toolName: context.toolName,
    decision: verdict.decision,
    cause: verdict.cause,
    input: context.input,
    reason: verdict.reason,
    violation,
  };
}

export function createApprovalGate(options: ApprovalGateOptions = {}): ApprovalGate {
  const decisions: ApprovalOutcome[] = [];
  const timer = options.timer ?? defaultTimeoutSeam;
  const timeoutMs = options.timeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS;
  let counter = 0;
  const nextId = options.ids ?? ((): string => `approval-${(counter += 1)}`);

  const ask = async (
    responder: PermissionResponder,
    request: PermissionRequest,
    context: ApprovalContext,
  ): Promise<Verdict> => {
    const settled = await settleWithin(async () => responder(request, context), {
      timeoutMs,
      timer,
      signal: options.signal,
    });
    if (settled.reason === 'timeout') {
      return TIMED_OUT;
    }
    if (settled.reason === 'aborted') {
      return ABORTED;
    }
    if (settled.reason === 'failed' || settled.value === undefined) {
      return SEND_FAILED;
    }
    const answer = settled.value;
    if (answer.approvalId !== undefined && answer.approvalId !== context.approvalId) {
      return MISMATCHED;
    }
    return answeredVerdict(answer);
  };

  return {
    decisions,

    async authorize(subject: ApprovalSubject): Promise<ApprovalOutcome> {
      // 每次调用都**新起一个审批标识**：审批绑定的是这一次调用，不是"这个工具"。
      // 同一工具再次触及同一边界要重新问，除非宿主自己在 responder 里记住了策略。
      const context: ApprovalContext = {
        approvalId: nextId(),
        callId: subject.callId,
        toolName: subject.toolName,
        input: snapshotInput(subject.input),
        signal: options.signal,
      };
      const violation = options.guard?.(subject);

      if (violation === undefined) {
        const outcome = outcomeOf(
          context,
          {
            decision: 'allowed-once',
            cause: 'not-required',
            reason: '本次调用未穿越需要审批的边界。',
          },
          undefined,
        );
        decisions.push(outcome);
        return outcome;
      }

      const responder = options.permission;
      const verdict =
        responder === undefined
          ? NO_CHANNEL
          : await ask(
              responder,
              { type: 'permission', violation, callId: subject.callId, toolName: subject.toolName },
              context,
            );
      const outcome = outcomeOf(context, verdict, violation);
      decisions.push(outcome);
      return outcome;
    },
  };
}
