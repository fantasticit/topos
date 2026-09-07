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
  ApprovalAuditRuntime,
  ApprovalContext,
  ApprovalGate,
  ApprovalOutcome,
  ApprovalPolicyRuntime,
  ApprovalSubject,
  AskCause,
  AskOutcome,
  AskResult,
  BoundaryGuard,
  InputResponder,
  PermissionAnswer,
  PermissionResponder,
  LoadedApprovalPolicy,
  PreparedApprovalPolicy,
} from './types.js';
export { APPROVAL_CAUSES, ASK_CAUSES, ASK_OUTCOMES } from './types.js';

export type { ApprovalGateOptions } from './approval.js';
export { DEFAULT_APPROVAL_TIMEOUT_MS, createApprovalGate } from './approval.js';
export { approvalCommandDigest, approvalInputDigest } from './approval-policy-gate.js';
export type { ApprovalAuditOptions } from './approval-audit.js';
export { createApprovalAuditRuntime } from './approval-audit.js';

export type { AskToolOptions } from './ask.js';
export { ASK_TOOL_NAME, DEFAULT_ASK_TIMEOUT_MS, createAskTools, createAskUserTool } from './ask.js';

export type {
  ApprovalDecisionSource,
  ApprovalMode,
  ApprovalModeSource,
  ApprovalPolicyDecision,
  ApprovalPolicyInput,
  ApprovalRule,
  ToolEffect,
} from './approval-policy.js';
export {
  APPROVAL_DECISION_SOURCES,
  APPROVAL_MODES,
  APPROVAL_MODE_SOURCES,
  TOOL_EFFECTS,
  evaluateApprovalPolicy,
  matchesApprovalTarget,
} from './approval-policy.js';

export type {
  ApprovalRuleStore,
  ApprovalSettingsDocument,
  EffectiveApprovalSettings,
  PersistableApprovalOptions,
} from './approval-store.js';
export {
  assertPersistableApprovalRule,
  createApprovalRuleStore,
  normalizeApprovalMatcher,
  readEffectiveApprovalSettings,
  writeApprovalSettings,
} from './approval-store.js';

export type {
  SecurityAuditEvent,
  SecurityAuditEventType,
  SecurityAuditPage,
  SecurityAuditQuery,
  SecurityAuditStore,
  SecurityAuditStoreOptions,
} from './security-audit.js';
export { SECURITY_AUDIT_EVENT_TYPES, createSecurityAuditStore } from './security-audit.js';

/*
 * **无人值守时的预先批准。**
 *
 * 转出的是"解析 + 处置"两件，不是一个开关：`parseUnattendedPreapproval` 是**唯一**
 * 造得出 `UnattendedPreapproval` 的地方（fail-closed，拒 `danger-full-access`、拒未知
 * 值、拒未知 violation 类别），`applyPreapproval` 是拿到闸门结局之后那一步。
 *
 * 两件都必须在公开面上：组合根要用前者解析任务文档，管线要用后者处置结局，
 * 而它们分处两个包。**少转一件的后果不是编译错误，是那一档能力对 daemon 不可达**
 * ——而 daemon 起来之后正是在无人值守地跑。
 */
export {
  NEVER_PREAPPROVABLE_VIOLATION_KINDS,
  PreapprovalError,
  applyPreapproval,
  isPreapprovalError,
  parseUnattendedPreapproval,
  isPreapprovalAllowed,
} from './approval.js';
export type { UnattendedPreapproval } from './types.js';
