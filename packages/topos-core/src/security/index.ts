/**
 * `src/security/` —— 审批与提问（design D6 / D7）。
 *
 * 两条路径共用一套超时接缝，但**降级方向相反**：权限一律 fail-closed，
 * 提问可以按合理默认继续。这个不对称是本模块存在的全部理由——把两者写在
 * 同一个文件里，迟早会有人为了"一致性"把它们对齐，而对齐的方向只会是危险的那一边。
 */
export type { Countdown, DeadlineOptions, Settled, SettleReason, TimeoutSeam } from './deadline.js';
export { defaultTimeoutSeam, settleWithin } from './deadline.js';

export type {
  ApprovalCause,
  ApprovalContext,
  ApprovalGate,
  ApprovalOutcome,
  ApprovalSubject,
  AskCause,
  AskOutcome,
  AskResult,
  BoundaryGuard,
  InputResponder,
  PermissionAnswer,
  PermissionResponder,
} from './types.js';
export { APPROVAL_CAUSES, ASK_CAUSES, ASK_OUTCOMES } from './types.js';

export type { ApprovalGateOptions } from './approval.js';
export { DEFAULT_APPROVAL_TIMEOUT_MS, createApprovalGate } from './approval.js';

export type { AskToolOptions } from './ask.js';
export { ASK_TOOL_NAME, DEFAULT_ASK_TIMEOUT_MS, createAskTools, createAskUserTool } from './ask.js';
