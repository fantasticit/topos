import { randomUUID } from 'node:crypto';

import {
  createApprovalAuditRuntime,
  createSessionApprovalRuleReader,
  isPreapprovalAllowed,
  type ApprovalCandidate,
  type ApprovalContext,
  type ApprovalPolicyRuntime,
  type ApprovalRule,
  type EffectiveApprovalSettings,
  type SecurityAuditStore,
  type SessionLog,
  type UnattendedPreapproval,
} from '@topos/core';

export interface HostPolicyInput {
  readonly workspaceId: string;
  readonly session: SessionLog;
  readonly unattended: boolean;
  readonly preapproval?: UnattendedPreapproval | undefined;
}

export interface HostPolicyDependencies {
  readonly audit: SecurityAuditStore;
  readonly settings: (workspaceId: string) => Promise<EffectiveApprovalSettings>;
  readonly rules: (workspaceId: string) => Promise<readonly ApprovalRule[]>;
  readonly saveRule: (rule: ApprovalRule, workspaceId: string) => Promise<void>;
  readonly validateRule: (rule: ApprovalRule, workspaceId: string) => Promise<ApprovalRule>;
  readonly recordRuleHit: (ruleId: string, workspaceId: string) => Promise<void>;
  readonly deleteWorkspaceRule: (ruleId: string, workspaceId: string) => Promise<void>;
}

function sessionRule(
  dependencies: HostPolicyDependencies,
  input: HostPolicyInput,
  candidate: ApprovalCandidate,
  context: ApprovalContext,
  rule: ApprovalRule,
) {
  const matcher = rule.matcher;
  const auditId = context.auditId ?? randomUUID();
  return {
    ruleId: rule.id,
    publish: async () => {
      await dependencies.validateRule(rule, input.workspaceId);
      await input.session.append([
        {
          type: 'approval.resolved',
          approvalId: context.approvalId,
          auditId,
          decision: candidate.action === 'allow' ? 'allowed-once' : 'rejected',
          source: 'user',
          candidateId: candidate.id,
          matchedRuleId: rule.id,
          actualScope: matcher,
          ruleScope: 'session',
          ruleActive: true,
          at: Date.now(),
        },
      ]);
    },
    rollback: async () => {
      await input.session.append([
        {
          type: 'approval.resolved',
          approvalId: context.approvalId,
          auditId,
          decision: 'rejected',
          source: 'audit-failure',
          matchedRuleId: rule.id,
          actualScope: matcher,
          ruleScope: 'session',
          ruleActive: false,
          at: Date.now(),
        },
      ]);
    },
  };
}

async function prepareSelection(
  dependencies: HostPolicyDependencies,
  input: HostPolicyInput,
  candidate: ApprovalCandidate,
  context: ApprovalContext,
) {
  if (candidate.scope === 'call' || candidate.matcher === undefined) {
    throw new TypeError('长期授权缺少有效范围。');
  }
  const rule = await dependencies.validateRule(
    {
      id: randomUUID(),
      effect: candidate.action,
      scope: candidate.scope,
      matcher: candidate.matcher,
      enabled: true,
      createdAt: new Date().toISOString(),
    },
    input.workspaceId,
  );
  if (candidate.scope === 'session') {
    return sessionRule(dependencies, input, candidate, context, rule);
  }
  return {
    ruleId: rule.id,
    publish: () => dependencies.saveRule(rule, input.workspaceId),
    rollback: () => dependencies.deleteWorkspaceRule(rule.id, input.workspaceId),
  };
}

export function createHostApprovalPolicy(
  dependencies: HostPolicyDependencies,
  input: HostPolicyInput,
): ApprovalPolicyRuntime {
  const sessionRules = createSessionApprovalRuleReader(input.session);
  return {
    isTaskPreapproved(violation) {
      return (
        input.preapproval !== undefined &&
        violation !== undefined &&
        isPreapprovalAllowed(violation.kind, input.preapproval)
      );
    },
    async validateSelection(candidate) {
      if (candidate.matcher === undefined || candidate.scope === 'call') {
        return;
      }
      await dependencies.validateRule(
        {
          id: 'candidate-validation',
          effect: candidate.action,
          scope: candidate.scope,
          matcher: candidate.matcher,
          enabled: true,
          createdAt: new Date().toISOString(),
        },
        input.workspaceId,
      );
    },
    audit: createApprovalAuditRuntime({
      audit: dependencies.audit,
      session: input.session,
      workspaceId: input.workspaceId,
      ids: randomUUID,
    }),
    async load() {
      const currentSessionRules = await sessionRules();
      return {
        ...(await dependencies.settings(input.workspaceId)),
        rules: [...(await dependencies.rules(input.workspaceId)), ...currentSessionRules],
        unattended: input.unattended,
      };
    },
    recordRuleHit: (ruleId) => dependencies.recordRuleHit(ruleId, input.workspaceId),
    prepareSelection: (candidate, context) =>
      prepareSelection(dependencies, input, candidate, context),
  };
}
