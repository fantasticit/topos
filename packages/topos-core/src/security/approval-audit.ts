import type { SecurityAuditStore } from './security-audit.js';
import type { ApprovalAuditRuntime, ApprovalOutcome } from './types.js';
import type { SessionLog } from '../session/log.js';
import type {
  ToolEffect,
  ApprovalDecisionSource,
  SecurityAuditEvent,
} from '../protocol/security.js';

const EFFECT_LABELS: Record<ToolEffect, string> = {
  read: '读取',
  write: '写入',
  process: '进程执行',
  external: '外部服务调用',
  destructive: '破坏性',
  unknown: '未知副作用',
};
const SOURCE_LABELS: Record<ApprovalDecisionSource, string> = {
  'hard-protection': '强制保护',
  'deny-rule': '拒绝规则',
  'allow-rule': '允许规则',
  'task-preapproval': '任务预批准',
  'mode-policy': '模式策略',
  user: '人工裁决',
  'no-channel': '无应答通道',
  'audit-failure': '审计故障',
};

export interface ApprovalAuditOptions {
  readonly audit: SecurityAuditStore;
  readonly session: SessionLog;
  readonly workspaceId: string;
  readonly ids: () => string;
  readonly now?: (() => number) | undefined;
  /** 审批由插件执行方发起时的请求方；写进本运行时产生的每一条中央审计记录。 */
  readonly requester?: SecurityAuditEvent['requester'];
}

function requesterOf(options: ApprovalAuditOptions): Pick<SecurityAuditEvent, 'requester'> {
  return options.requester === undefined
    ? {}
    : { requester: { owner: options.requester.owner, name: options.requester.name } };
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
  requestedAt: Map<string, number>,
  input: Parameters<ApprovalAuditRuntime['requested']>[0],
): Promise<string> {
  const { context, policy } = input;
  const auditId = options.ids();
  const at = options.now?.() ?? Date.now();
  const actionSummary = `${context.toolName} 发起${EFFECT_LABELS[policy.effect]}操作`;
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
    ...(input.action === undefined ? {} : { action: input.action }),
    ...requesterOf(options),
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
  requestedAt.set(context.approvalId, at);
  return auditId;
}

async function resolved(
  options: ApprovalAuditOptions,
  requestedAt: Map<string, number>,
  outcome: ApprovalOutcome,
): Promise<void> {
  const auditId = outcome.auditId;
  if (auditId === undefined) {
    throw new TypeError('审批裁决缺少中央审计编号。');
  }
  const at = options.now?.() ?? Date.now();
  const startedAt = requestedAt.get(outcome.approvalId);
  requestedAt.delete(outcome.approvalId);
  const target = outcome.grantedMatcher ?? outcome.evaluatedTarget;
  await options.audit.append({
    id: `${auditId}:resolved`,
    at,
    type: 'approval.resolved',
    workspaceId: options.workspaceId,
    sessionId: options.session.sessionId,
    callId: outcome.callId,
    toolName: outcome.toolName,
    resourceKind: target?.kind,
    // 给人的那份文字进审计记录；工具结果里那份（`modelText`）是写给模型的。
    actionSummary: `${outcome.toolName}：${outcome.userText}`,
    targetSummary: target === undefined ? undefined : JSON.stringify(target),
    targetMatcher: target,
    decision: auditDecision(outcome),
    decisionSource: outcome.decisionSource,
    matchedRuleId: outcome.matchedRuleId,
    matchedRuleIds: outcome.matchedRuleIds,
    chain: [
      ...(outcome.decisionSource === undefined
        ? []
        : [`裁决来源：${SOURCE_LABELS[outcome.decisionSource]}`]),
      ...(
        outcome.matchedRuleIds ??
        (outcome.matchedRuleId === undefined ? [] : [outcome.matchedRuleId])
      ).map((id) => `命中规则：${id}`),
    ],
    ...requesterOf(options),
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
      ...(startedAt === undefined ? {} : { durationMs: Math.max(0, at - startedAt) }),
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
    ...requesterOf(options),
  });
}

export function createApprovalAuditRuntime(options: ApprovalAuditOptions): ApprovalAuditRuntime {
  const requestedAt = new Map<string, number>();
  return {
    requested: (input) => requested(options, requestedAt, input),
    resolved: (outcome) => resolved(options, requestedAt, outcome),
    execution: (outcome, result) => execution(options, outcome, result),
  };
}
