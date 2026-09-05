import type {
  ApprovalMode,
  ApprovalRule,
  EffectiveApprovalSettings,
  SecurityAuditPage,
  SecurityAuditQuery,
} from '@topos/core/protocol';

import type { HostBridge } from './host-bridge.js';

export interface SecurityOverview {
  readonly settings: EffectiveApprovalSettings;
  readonly counts: { readonly allow: number; readonly deny: number; readonly external: number };
  readonly recentBlocked: SecurityAuditPage['items'];
}

function recordOf(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`${label} 返回了无法识别的数据。`);
  }
  return value as Record<string, unknown>;
}

export async function loadSecurityOverview(
  bridge: HostBridge,
  workspaceId: string,
): Promise<SecurityOverview> {
  return recordOf(
    await bridge.call('security.overview', workspaceId === '' ? {} : { workspaceId }),
    '安全中心',
  ) as unknown as SecurityOverview;
}

export async function loadApprovalRules(
  bridge: HostBridge,
  workspaceId: string,
): Promise<readonly ApprovalRule[]> {
  const value = await bridge.call('security.rules', workspaceId === '' ? {} : { workspaceId });
  if (!Array.isArray(value)) {
    throw new TypeError('审批规则返回了无法识别的数据。');
  }
  return value as readonly ApprovalRule[];
}

export async function updateApprovalMode(
  bridge: HostBridge,
  workspaceId: string,
  scope: 'user' | 'workspace',
  mode: ApprovalMode,
): Promise<EffectiveApprovalSettings> {
  return recordOf(
    await bridge.call('security.settings.update', {
      scope,
      mode,
      ...(workspaceId === '' ? {} : { workspaceId }),
    }),
    '审批设置',
  ) as unknown as EffectiveApprovalSettings;
}

export async function setHighRiskApproval(
  bridge: HostBridge,
  workspaceId: string,
  enabled: boolean,
): Promise<EffectiveApprovalSettings> {
  return recordOf(
    await bridge.call('security.settings.update', {
      scope: 'user',
      allowHighRiskPersistentGrants: enabled,
      confirmed: enabled,
      ...(workspaceId === '' ? {} : { workspaceId }),
    }),
    '高级审批设置',
  ) as unknown as EffectiveApprovalSettings;
}

export async function setApprovalRuleEnabled(
  bridge: HostBridge,
  workspaceId: string,
  rule: ApprovalRule,
  enabled: boolean,
): Promise<void> {
  await bridge.call('security.rule.enable', {
    ruleId: rule.id,
    scope: rule.scope,
    enabled,
    ...(rule.effect === 'deny' && !enabled ? { confirmed: true } : {}),
    ...(workspaceId === '' ? {} : { workspaceId }),
  });
}

export async function removeApprovalRule(
  bridge: HostBridge,
  workspaceId: string,
  rule: ApprovalRule,
): Promise<void> {
  await bridge.call('security.rule.delete', {
    ruleId: rule.id,
    scope: rule.scope,
    ...(workspaceId === '' ? {} : { workspaceId }),
  });
}

export async function saveApprovalRule(
  bridge: HostBridge,
  workspaceId: string,
  rule: ApprovalRule,
): Promise<void> {
  await bridge.call('security.rule.save', {
    rule,
    ...(rule.scope === 'user' && rule.effect === 'allow' ? { confirmed: true } : {}),
    ...(workspaceId === '' ? {} : { workspaceId }),
  });
}

export async function loadSecurityAudit(
  bridge: HostBridge,
  workspaceId: string,
  query: SecurityAuditQuery = {},
): Promise<SecurityAuditPage> {
  const { workspaceId: requestedWorkspaceId, ...rest } = query;
  const selectedWorkspaceId = requestedWorkspaceId ?? workspaceId;
  return recordOf(
    await bridge.call('security.audit.query', {
      ...rest,
      ...(selectedWorkspaceId === '' ? {} : { workspaceId: selectedWorkspaceId }),
    }),
    '安全审计',
  ) as unknown as SecurityAuditPage;
}

export async function exportSecurityAudit(
  bridge: HostBridge,
  workspaceId: string,
  format: 'jsonl' | 'csv',
): Promise<string> {
  const result = recordOf(
    await bridge.call('security.audit.export', {
      format,
      ...(workspaceId === '' ? {} : { workspaceId }),
    }),
    '安全审计导出',
  );
  return typeof result['content'] === 'string' ? result['content'] : '';
}

export async function previewAuditPurge(
  bridge: HostBridge,
  fromDay: string,
  toDay: string,
): Promise<{ readonly from: string; readonly to: string; readonly records: number }> {
  return recordOf(
    await bridge.call('security.audit.purge-preview', { fromDay, toDay }),
    '安全审计清理预览',
  ) as unknown as { readonly from: string; readonly to: string; readonly records: number };
}

export async function purgeAudit(
  bridge: HostBridge,
  fromDay: string,
  toDay: string,
): Promise<void> {
  await bridge.call('security.audit.purge', { fromDay, toDay, confirmed: true });
}
