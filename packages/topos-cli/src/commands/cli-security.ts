import { randomUUID } from 'node:crypto';
import path from 'node:path';

import {
  assertPersistableApprovalRule,
  createApprovalAuditRuntime,
  createApprovalRuleStore,
  createSecurityAuditStore,
  createSessionApprovalRuleReader,
  normalizeApprovalMatcher,
  readEffectiveApprovalSettings,
  type ApprovalCandidate,
  type ApprovalContext,
  type ApprovalPolicyRuntime,
  type ApprovalRule,
  type ApprovalRuleStore,
  type SessionContext,
  type SecurityAuditEvent,
} from '@topos/core';

function storesOf(session: SessionContext) {
  const workspace = session.workspace;
  const process = workspace.process;
  return {
    user: createApprovalRuleStore(
      process.storage.createDocStore(process.layout.user(workspace.userId).security),
    ),
    workspace: createApprovalRuleStore(
      process.storage.createDocStore(
        process.layout.workspace(workspace.userId, workspace.workspaceId).security,
      ),
    ),
  };
}

async function rulesOf(stores: {
  readonly user: ApprovalRuleStore;
  readonly workspace: ApprovalRuleStore;
}): Promise<readonly ApprovalRule[]> {
  return [...(await stores.user.list()), ...(await stores.workspace.list())];
}

interface CliPolicyContext {
  readonly session: SessionContext;
  readonly stores: ReturnType<typeof storesOf>;
  readonly userDocs: ReturnType<
    SessionContext['workspace']['process']['storage']['createDocStore']
  >;
  readonly workspaceDocs: ReturnType<
    SessionContext['workspace']['process']['storage']['createDocStore']
  >;
}

async function validateCliRule(runtime: CliPolicyContext, rule: ApprovalRule): Promise<void> {
  const current = normalizeApprovalMatcher(
    rule.matcher,
    runtime.session.workspace.process.pathResolver,
  );
  if (JSON.stringify(current) !== JSON.stringify(rule.matcher)) {
    throw new TypeError('审批目标已变更，不能发布授权。请重新审批当前目标。');
  }
  const settings = await readEffectiveApprovalSettings(runtime.userDocs, runtime.workspaceDocs);
  assertPersistableApprovalRule(rule, {
    allowHighRiskPersistentGrants: settings.allowHighRiskPersistentGrants,
    runtimeCriticalRoots: [runtime.session.workspace.process.home],
  });
}

async function prepareCliSelection(
  runtime: CliPolicyContext,
  candidate: ApprovalCandidate,
  context: ApprovalContext,
) {
  if (candidate.scope === 'call' || candidate.matcher === undefined) {
    throw new TypeError('长期授权缺少有效范围。');
  }
  const matcher = candidate.matcher;
  const rule: ApprovalRule = {
    id: randomUUID(),
    effect: candidate.action,
    scope: candidate.scope,
    matcher,
    enabled: true,
    createdAt: new Date().toISOString(),
    affectsUnattended: true,
  };
  await validateCliRule(runtime, rule);
  if (candidate.scope === 'session') {
    const auditId = context.auditId ?? randomUUID();
    const publish = async () => {
      await validateCliRule(runtime, rule);
      await runtime.session.log.append([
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
    };
    return {
      publish,
      ruleId: rule.id,
      rollback: async () => {
        await runtime.session.log.append([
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
  return {
    ruleId: rule.id,
    publish: async () => {
      await validateCliRule(runtime, rule);
      await runtime.stores.workspace.save(rule);
    },
    rollback: async () => {
      await runtime.stores.workspace.delete(rule.id);
    },
  };
}

/** CLI 与桌面宿主共享同一规则文档、模式设置和中央审计分片。 */
export function createCliApprovalPolicy(
  session: SessionContext,
  unattended = false,
): ApprovalPolicyRuntime {
  const workspace = session.workspace;
  const process = workspace.process;
  const userSecurity = process.layout.user(workspace.userId).security;
  const userDocs = process.storage.createDocStore(userSecurity);
  const workspaceDocs = process.storage.createDocStore(
    process.layout.workspace(workspace.userId, workspace.workspaceId).security,
  );
  const stores = storesOf(session);
  const runtime = { session, stores, userDocs, workspaceDocs };
  const sessionRules = createSessionApprovalRuleReader(session.log);
  const openEvents = () =>
    process.storage.createEventStore<SecurityAuditEvent>(
      path.join(userSecurity, 'audit', 'events'),
    );
  const audit = createSecurityAuditStore({
    events: openEvents(),
    openEvents,
    docs: process.storage.createDocStore(path.join(userSecurity, 'audit', 'index')),
    retentionDays: async () => (await readEffectiveApprovalSettings(userDocs)).auditRetentionDays,
  });

  return {
    async load() {
      return {
        ...(await readEffectiveApprovalSettings(userDocs, workspaceDocs)),
        rules: [...(await rulesOf(stores)), ...(await sessionRules())],
        unattended,
      };
    },
    async validateSelection(candidate) {
      if (candidate.scope === 'call' || candidate.matcher === undefined) {
        return;
      }
      await validateCliRule(runtime, {
        id: 'candidate-validation',
        effect: candidate.action,
        scope: candidate.scope,
        matcher: candidate.matcher,
        enabled: true,
        createdAt: new Date().toISOString(),
      });
    },
    async recordRuleHit(ruleId) {
      const rule = (await rulesOf(stores)).find((one) => one.id === ruleId);
      if (rule?.scope === 'user') {
        await stores.user.recordHit(ruleId);
      } else if (rule?.scope === 'workspace') {
        await stores.workspace.recordHit(ruleId);
      }
    },
    audit: createApprovalAuditRuntime({
      audit,
      session: session.log,
      workspaceId: workspace.workspaceId,
      ids: randomUUID,
    }),
    prepareSelection: (candidate, context) => prepareCliSelection(runtime, candidate, context),
  };
}

/** 把旧授权只读投影成新规则；旧文件不删除、不改写。 */
export async function migrateCliMcpApprovals(
  session: SessionContext,
  candidates: readonly ApprovalRule[],
): Promise<void> {
  const stores = storesOf(session);
  for (const candidate of candidates) {
    await stores.workspace.migrate(candidate);
  }
}
