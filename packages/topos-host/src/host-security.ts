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

function storesFor(process: ProcessContext, userId: string, workspaceId?: string) {
  const user = createApprovalRuleStore(
    process.storage.createDocStore(process.layout.user(userId).security),
  );
  const workspace =
    workspaceId === undefined
      ? undefined
      : createApprovalRuleStore(
          process.storage.createDocStore(process.layout.workspace(userId, workspaceId).security),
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
    throw new TypeError('工作区审批规则必须绑定一个工作区。');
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
  const stores = storesFor(context.process, context.userId, workspaceId);
  return [
    ...(await stores.user.list()),
    ...(stores.workspace === undefined ? [] : await stores.workspace.list()),
  ];
}

async function saveRuleFor(
  context: GovernanceContext,
  rule: ApprovalRule,
  workspaceId?: string,
): Promise<void> {
  if (rule.scope === 'session') {
    throw new TypeError('会话规则只能由正在运行的会话日志创建。');
  }
  const scope = rule.scope;
  const normalizedRule = {
    ...rule,
    matcher: normalizeApprovalMatcher(rule.matcher, context.process.pathResolver),
  };
  const current = await settingsFor(context, workspaceId);
  assertPersistableApprovalRule(normalizedRule, {
    allowHighRiskPersistentGrants: current.allowHighRiskPersistentGrants,
    runtimeCriticalRoots: [context.process.home],
  });
  const targetStore = storeOf(storesFor(context.process, context.userId, workspaceId), scope);
  const previous = (await targetStore.list()).find((item) => item.id === normalizedRule.id);
  await noteGovernance(context, {
    type: 'rule.mutated',
    ...(workspaceId === undefined ? {} : { workspaceId }),
    resourceKind: normalizedRule.matcher.kind,
    actionSummary: previous === undefined ? '创建审批规则' : '修改审批规则',
    targetSummary: JSON.stringify({ before: previous, after: normalizedRule }),
    targetMatcher: normalizedRule.matcher,
    matchedRuleId: normalizedRule.id,
  });
  await targetStore.save(normalizedRule);
}

async function writeSettingsFor(
  context: GovernanceContext,
  workspaceId: string | undefined,
  scope: 'user' | 'workspace',
  value: ApprovalSettingsDocument,
): Promise<void> {
  const previous = await settingsFor(context, workspaceId);
  if (scope === 'workspace' && workspaceId === undefined) {
    throw new TypeError('工作区审批设置必须绑定一个工作区。');
  }
  let docs = context.userDocs;
  if (scope === 'workspace' && workspaceId !== undefined) {
    docs = context.process.storage.createDocStore(
      context.process.layout.workspace(context.userId, workspaceId).security,
    );
  }
  await writeApprovalSettings(docs, value);
  await noteGovernance(context, {
    type: 'mode.changed',
    ...(workspaceId === undefined ? {} : { workspaceId }),
    resourceKind: 'approval-settings',
    actionSummary: '修改审批设置',
    targetSummary: JSON.stringify({
      scope,
      before: previous,
      after: await settingsFor(context, workspaceId),
    }),
  });
}

async function deleteRuleFor(
  context: GovernanceContext,
  ruleId: string,
  scope: 'user' | 'workspace',
  workspaceId?: string,
): Promise<boolean> {
  const targetStore = storeOf(storesFor(context.process, context.userId, workspaceId), scope);
  const previous = (await targetStore.list()).find((rule) => rule.id === ruleId);
  const deleted = await targetStore.delete(ruleId);
  if (deleted) {
    await noteGovernance(context, {
      type: 'rule.mutated',
      ...(workspaceId === undefined ? {} : { workspaceId }),
      resourceKind: previous?.matcher.kind ?? 'approval-rule',
      actionSummary: '撤销审批规则',
      targetSummary: JSON.stringify({ before: previous, after: null }),
      ...(previous === undefined ? {} : { targetMatcher: previous.matcher }),
      matchedRuleId: ruleId,
    });
  }
  return deleted;
}

async function setRuleEnabledFor(
  context: GovernanceContext,
  ruleId: string,
  scope: 'user' | 'workspace',
  enabled: boolean,
  workspaceId?: string,
): Promise<ApprovalRule> {
  const targetStore = storeOf(storesFor(context.process, context.userId, workspaceId), scope);
  const previous = (await targetStore.list()).find((rule) => rule.id === ruleId);
  const updated = await targetStore.setEnabled(ruleId, enabled);
  await noteGovernance(context, {
    type: 'rule.mutated',
    ...(workspaceId === undefined ? {} : { workspaceId }),
    resourceKind: updated.matcher.kind,
    actionSummary: enabled ? '启用审批规则' : '停用审批规则',
    targetSummary: JSON.stringify({ before: previous, after: updated }),
    targetMatcher: updated.matcher,
    matchedRuleId: ruleId,
  });
  return updated;
}

async function migrateLegacyMcpApprovalsFor(
  context: GovernanceContext,
  workspaceId: string,
  candidates: readonly ApprovalRule[],
): Promise<void> {
  const store = storeOf(storesFor(context.process, context.userId, workspaceId), 'workspace');
  for (const candidate of candidates) {
    if (!(await store.migrate(candidate, () => saveRuleFor(context, candidate, workspaceId)))) {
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
          saveRule: (rule, workspaceId) => saveRuleFor(context, rule, workspaceId),
          async recordRuleHit(ruleId, workspaceId) {
            const available = await rulesFor(context, workspaceId);
            const rule = available.find((item) => item.id === ruleId);
            if (rule === undefined || rule.scope === 'session') {
              return;
            }
            await storeOf(storesFor(process, userId, workspaceId), rule.scope).recordHit(ruleId);
          },
          async deleteWorkspaceRule(ruleId, workspaceId) {
            await storeOf(storesFor(process, userId, workspaceId), 'workspace').delete(ruleId);
          },
        },
        input,
      );
    },
  };
}
