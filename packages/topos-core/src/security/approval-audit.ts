import type { SecurityAuditStore } from './security-audit.js';
import type { ApprovalAuditRuntime, ApprovalOutcome } from './types.js';
import type { SessionLog } from '../session/log.js';

export interface ApprovalAuditOptions {
  readonly audit: SecurityAuditStore;
  readonly session: SessionLog;
  readonly workspaceId: string;
  readonly ids: () => string;
  readonly now?: (() => number) | undefined;
}

function auditDecision(outcome: ApprovalOutcome) {
  if (outcome.decision === 'allowed-once') {
    return 'approved' as const;
  }
  if (outcome.decision === 'cancelled') {
    return 'cancelled' as const;
  }
  if (outcome.decision === 'unavailable') {
    return 'unavailable' as const;
  }
  return 'denied' as const;
}

async function requested(
  options: ApprovalAuditOptions,
  input: Parameters<ApprovalAuditRuntime['requested']>[0],
): Promise<string> {
  const { context, policy } = input;
  const auditId = options.ids();
  const at = options.now?.() ?? Date.now();
  const actionSummary = `${context.toolName} 发起${policy.effect}操作`;
  await options.audit.append({
    id: auditId,
    at,
    type: 'approval.requested',
    workspaceId: options.workspaceId,
    sessionId: options.session.sessionId,
    callId: context.callId,
    toolName: context.toolName,
    resourceKind: policy.target.kind,
    actionSummary,
    targetSummary: JSON.stringify(policy.target),
    targetMatcher: policy.target,
    rawInput: context.input,
    chain: ['强制保护', '拒绝规则', '允许规则', '任务预批准', '模式策略'],
  });
  await options.session.append([
    {
      type: 'approval.requested',
      approvalId: context.approvalId,
      auditId,
      callId: context.callId,
      toolName: context.toolName,
      actionSummary,
      mode: policy.mode,
      modeSource: policy.modeSource,
      at,
    },
  ]);
  return auditId;
}

async function resolved(options: ApprovalAuditOptions, outcome: ApprovalOutcome): Promise<void> {
  const auditId = outcome.auditId;
  if (auditId === undefined) {
    throw new TypeError('审批裁决缺少中央审计编号。');
  }
  const at = options.now?.() ?? Date.now();
  await options.audit.append({
    id: `${auditId}:resolved`,
    at,
    type: 'approval.resolved',
    workspaceId: options.workspaceId,
    sessionId: options.session.sessionId,
    callId: outcome.callId,
    toolName: outcome.toolName,
    resourceKind: outcome.grantedMatcher?.kind,
    actionSummary: `${outcome.toolName} 审批完成`,
    targetSummary:
      outcome.grantedMatcher === undefined ? undefined : JSON.stringify(outcome.grantedMatcher),
    targetMatcher: outcome.grantedMatcher,
    decision: auditDecision(outcome),
    decisionSource: outcome.decisionSource,
    matchedRuleId: outcome.matchedRuleId,
    matchedRuleIds: outcome.matchedRuleIds,
    chain: [
      ...(outcome.decisionSource === undefined ? [] : [`裁决来源：${outcome.decisionSource}`]),
      ...(outcome.matchedRuleIds ?? []).map((id) => `命中规则：${id}`),
    ],
  });
  if (outcome.actualScope === 'session' && outcome.decisionSource === 'user') {
    return;
  }
  await options.session.append([
    {
      type: 'approval.resolved',
      approvalId: outcome.approvalId,
      auditId,
      decision: outcome.decision,
      source: outcome.decisionSource ?? 'mode-policy',
      ...(outcome.matchedRuleId === undefined ? {} : { matchedRuleId: outcome.matchedRuleId }),
      ...(outcome.matchedRuleIds === undefined ? {} : { matchedRuleIds: outcome.matchedRuleIds }),
      ...(outcome.grantedMatcher === undefined ? {} : { actualScope: outcome.grantedMatcher }),
      at,
    },
  ]);
}

async function execution(
  options: ApprovalAuditOptions,
  outcome: ApprovalOutcome,
  result: Parameters<NonNullable<ApprovalAuditRuntime['execution']>>[1],
): Promise<void> {
  if (outcome.auditId === undefined) {
    return;
  }
  await options.audit.append({
    id: `${outcome.auditId}:execution`,
    at: options.now?.() ?? Date.now(),
    type: 'execution.resolved',
    workspaceId: options.workspaceId,
    sessionId: options.session.sessionId,
    callId: outcome.callId,
    toolName: outcome.toolName,
    actionSummary: `${outcome.toolName} 执行完成`,
    execution: {
      status: result.ok ? 'succeeded' : 'failed',
      ...(result.code === undefined ? {} : { code: result.code }),
      ...(result.exitCode === undefined ? {} : { exitCode: result.exitCode }),
    },
  });
}

export function createApprovalAuditRuntime(options: ApprovalAuditOptions): ApprovalAuditRuntime {
  return {
    requested: (input) => requested(options, input),
    resolved: (outcome) => resolved(options, outcome),
    execution: (outcome, result) => execution(options, outcome, result),
  };
}
