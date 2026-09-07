import { randomUUID } from 'node:crypto';
import path from 'node:path';

import {
  assertPersistableApprovalRule,
  createApprovalRuleStore,
  createSecurityAuditStore,
  normalizeApprovalMatcher,
  readEffectiveApprovalSettings,
  writeApprovalSettings,
  type ApprovalPolicyRuntime,
  type ApprovalRule,
  type ApprovalRuleStore,
  type ApprovalSettingsDocument,
  type EffectiveApprovalSettings,
  type ProcessContext,
  type SecurityAuditStore,
  type SecurityAuditEvent,
  type SessionLog,
  type UnattendedPreapproval,
} from '@topos/core';

import { createHostApprovalPolicy } from './host-approval-policy.js';
import { failWorkspace } from './errors.js';

export interface HostSecurity {
  readonly audit: SecurityAuditStore;
  noteGovernance(event: Omit<SecurityAuditEvent, 'id' | 'at'>): Promise<void>;
  settings(workspaceId?: string | undefined): Promise<EffectiveApprovalSettings>;
  writeSettings(
    workspaceId: string | undefined,
    scope: 'user' | 'workspace',
    settings: ApprovalSettingsDocument,
  ): Promise<void>;
  rules(workspaceId?: string | undefined): Promise<readonly ApprovalRule[]>;
  saveRule(rule: ApprovalRule, workspaceId?: string | undefined): Promise<void>;
  deleteRule(ruleId: string, scope: 'user' | 'workspace', workspaceId?: string): Promise<boolean>;
  setRuleEnabled(
    ruleId: string,
    scope: 'user' | 'workspace',
    enabled: boolean,
    workspaceId?: string,
  ): Promise<ApprovalRule>;
  migrateLegacyMcpApprovals(
    workspaceId: string,
    candidates: readonly ApprovalRule[],
  ): Promise<void>;
  policyFor(input: {
    readonly workspaceId: string;
    readonly session: SessionLog;
    readonly unattended: boolean;
    readonly preapproval?: UnattendedPreapproval | undefined;
  }): ApprovalPolicyRuntime;
}

function storesFor(context: GovernanceContext, workspaceId?: string) {
  const { process, userId } = context;
  const beforeCommit = async (
    before: ApprovalRule | undefined,
    after: ApprovalRule | undefined,
  ) => {
    const rule = after ?? before;
    if (rule === undefined) {
      return;
    }
    await noteGovernance(context, {
      type: 'rule.mutated',
      ...(workspaceId === undefined ? {} : { workspaceId }),
      resourceKind: rule.matcher.kind,
      actionSummary: after === undefined ? '撤销审批规则' : '保存审批规则',
      targetSummary: JSON.stringify({ before: before ?? null, after: after ?? null }),
      targetMatcher: rule.matcher,
      matchedRuleId: rule.id,
    });
  };
  const user = createApprovalRuleStore(
    process.storage.createDocStore(process.layout.user(userId).security),
    beforeCommit,
  );
  const workspace =
    workspaceId === undefined
      ? undefined
      : createApprovalRuleStore(
          process.storage.createDocStore(process.layout.workspace(userId, workspaceId).security),
          beforeCommit,
        );
  return { user, workspace };
}

function storeOf(
  stores: { readonly user: ApprovalRuleStore; readonly workspace: ApprovalRuleStore | undefined },
  scope: 'user' | 'workspace',
): ApprovalRuleStore {
  if (scope === 'user') {
    return stores.user;
  }
  if (stores.workspace === undefined) {
    failWorkspace();
  }
  return stores.workspace;
}

interface GovernanceContext {
  readonly process: ProcessContext;
  readonly userId: string;
  readonly userDocs: ReturnType<ProcessContext['storage']['createDocStore']>;
  readonly audit: SecurityAuditStore;
}

async function settingsFor(
  context: GovernanceContext,
  workspaceId?: string,
): Promise<EffectiveApprovalSettings> {
  const workspaceDocs =
    workspaceId === undefined
      ? undefined
      : context.process.storage.createDocStore(
          context.process.layout.workspace(context.userId, workspaceId).security,
        );
  return readEffectiveApprovalSettings(context.userDocs, workspaceDocs);
}

async function noteGovernance(
  context: GovernanceContext,
  event: Omit<SecurityAuditEvent, 'id' | 'at'>,
): Promise<void> {
  await context.audit.append({ ...event, id: randomUUID(), at: Date.now() });
}

async function rulesFor(
  context: GovernanceContext,
  workspaceId?: string,
): Promise<readonly ApprovalRule[]> {
  const stores = storesFor(context, workspaceId);
  return [
    ...(await stores.user.list()),
    ...(stores.workspace === undefined ? [] : await stores.workspace.list()),
  ];
}

async function normalizedRuleFor(
  context: GovernanceContext,
  rule: ApprovalRule,
  workspaceId?: string,
  frozen = false,
): Promise<ApprovalRule> {
  const scope = rule.scope;
  const normalizedRule = {
    ...rule,
    matcher: normalizeApprovalMatcher(rule.matcher, context.process.pathResolver),
  };
  if (frozen && JSON.stringify(normalizedRule.matcher) !== JSON.stringify(rule.matcher)) {
    throw new TypeError('审批目标已变更，不能发布授权。请重新审批当前目标。');
  }
  const current = await settingsFor(context, workspaceId);
  assertPersistableApprovalRule(normalizedRule, {
    allowHighRiskPersistentGrants: current.allowHighRiskPersistentGrants,
    runtimeCriticalRoots: [context.process.home],
  });
  return { ...normalizedRule, scope };
}

async function saveRuleFor(
  context: GovernanceContext,
  rule: ApprovalRule,
  workspaceId?: string,
  frozen = false,
): Promise<void> {
  const normalized = await normalizedRuleFor(context, rule, workspaceId, frozen);
  if (normalized.scope === 'session') {
    throw new TypeError('会话规则只能由正在运行的会话日志创建。');
  }
  await storeOf(storesFor(context, workspaceId), normalized.scope).save(normalized);
}

async function writeSettingsFor(
  context: GovernanceContext,
  workspaceId: string | undefined,
  scope: 'user' | 'workspace',
  value: ApprovalSettingsDocument,
): Promise<void> {
  if (scope === 'workspace' && workspaceId === undefined) {
    failWorkspace();
  }
  let docs = context.userDocs;
  if (scope === 'workspace' && workspaceId !== undefined) {
    docs = context.process.storage.createDocStore(
      context.process.layout.workspace(context.userId, workspaceId).security,
    );
  }
  await writeApprovalSettings(docs, value, async (before, after) =>
    noteGovernance(context, {
      type: 'mode.changed',
      ...(workspaceId === undefined ? {} : { workspaceId }),
      resourceKind: 'approval-settings',
      actionSummary: '修改审批设置',
      targetSummary: JSON.stringify({
        scope,
        before,
        after,
      }),
    }),
  );
}

async function deleteRuleFor(
  context: GovernanceContext,
  ruleId: string,
  scope: 'user' | 'workspace',
  workspaceId?: string,
): Promise<boolean> {
  return storeOf(storesFor(context, workspaceId), scope).delete(ruleId);
}

async function setRuleEnabledFor(
  context: GovernanceContext,
  ruleId: string,
  scope: 'user' | 'workspace',
  enabled: boolean,
  workspaceId?: string,
): Promise<ApprovalRule> {
  return storeOf(storesFor(context, workspaceId), scope).setEnabled(ruleId, enabled);
}

async function migrateLegacyMcpApprovalsFor(
  context: GovernanceContext,
  workspaceId: string,
  candidates: readonly ApprovalRule[],
): Promise<void> {
  const store = storeOf(storesFor(context, workspaceId), 'workspace');
  for (const candidate of candidates) {
    const normalized = await normalizedRuleFor(context, candidate, workspaceId);
    if (!(await store.migrate(normalized))) {
      continue;
    }
    await noteGovernance(context, {
      type: 'mcp.authorization.changed',
      workspaceId,
      resourceKind: 'external-tool',
      actionSummary: '迁移旧版 MCP 工作区授权',
      targetSummary: JSON.stringify(candidate.matcher),
      targetMatcher: candidate.matcher,
      matchedRuleId: candidate.id,
    });
  }
}

export function createHostSecurity(process: ProcessContext, userId: string): HostSecurity {
  const userSecurity = process.layout.user(userId).security;
  const userDocs = process.storage.createDocStore(userSecurity);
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
  // 宿主启动即触发一次过期 UTC 分片清理；查询与导出前仍会再次执行。
  void audit.cleanupExpired().catch(() => undefined);
  const context: GovernanceContext = { process, userId, userDocs, audit };

  return {
    audit,
    noteGovernance: (event) => noteGovernance(context, event),
    settings: (workspaceId) => settingsFor(context, workspaceId),
    async writeSettings(workspaceId, scope, value) {
      await writeSettingsFor(context, workspaceId, scope, value);
    },
    rules: (workspaceId) => rulesFor(context, workspaceId),
    saveRule: (rule, workspaceId) => saveRuleFor(context, rule, workspaceId),
    async deleteRule(ruleId, scope, workspaceId) {
      return deleteRuleFor(context, ruleId, scope, workspaceId);
    },
    async setRuleEnabled(ruleId, scope, enabled, workspaceId) {
      return setRuleEnabledFor(context, ruleId, scope, enabled, workspaceId);
    },
    async migrateLegacyMcpApprovals(workspaceId, candidates) {
      await migrateLegacyMcpApprovalsFor(context, workspaceId, candidates);
    },
    policyFor(input) {
      return createHostApprovalPolicy(
        {
          audit,
          settings: (workspaceId) => settingsFor(context, workspaceId),
          rules: (workspaceId) => rulesFor(context, workspaceId),
          saveRule: (rule, workspaceId) => saveRuleFor(context, rule, workspaceId, true),
          validateRule: (rule, workspaceId) => normalizedRuleFor(context, rule, workspaceId, true),
          async recordRuleHit(ruleId, workspaceId) {
            const available = await rulesFor(context, workspaceId);
            const rule = available.find((item) => item.id === ruleId);
            if (rule === undefined || rule.scope === 'session') {
              return;
            }
            await storeOf(storesFor(context, workspaceId), rule.scope).recordHit(ruleId);
          },
          async deleteWorkspaceRule(ruleId, workspaceId) {
            // 收回尚未完成审批的新增授权，即使审计已经不可用也必须执行。
            await createApprovalRuleStore(
              process.storage.createDocStore(
                process.layout.workspace(userId, workspaceId).security,
              ),
            ).delete(ruleId);
          },
        },
        input,
      );
    },
  };
}
