import type {
  ApprovalMode,
  ApprovalRule,
  EffectiveApprovalSettings,
  SecurityAuditPage,
  SecurityAuditQuery,
} from '@topos/core/protocol';

import type { HostBridge } from '@/platform/host/host-bridge.js';

import type { SecurityOverview } from '@/features/security/model/security-port.js';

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
  const effective = bridge.call('security.overview', workspaceId === '' ? {} : { workspaceId });
  const [overview, userOverview] = await Promise.all([
    effective,
    workspaceId === '' ? effective : bridge.call('security.overview', {}),
  ]);
  return {
    ...recordOf(overview, '安全中心'),
    userSettings: recordOf(userOverview, '用户安全设置')['settings'],
  } as unknown as SecurityOverview;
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
  confirmed = false,
): Promise<EffectiveApprovalSettings> {
  return recordOf(
    await bridge.call('security.settings.update', {
      scope: 'user',
      allowHighRiskPersistentGrants: enabled,
      confirmed,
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
  confirmed = false,
): Promise<void> {
  await bridge.call('security.rule.enable', {
    ruleId: rule.id,
    scope: rule.scope,
    enabled,
    confirmed,
    ...(workspaceId === '' ? {} : { workspaceId }),
  });
}

export async function removeApprovalRule(
  bridge: HostBridge,
  workspaceId: string,
  rule: ApprovalRule,
  confirmed = false,
): Promise<void> {
  await bridge.call('security.rule.delete', {
    confirmed,
    ruleId: rule.id,
    scope: rule.scope,
    ...(workspaceId === '' ? {} : { workspaceId }),
  });
}

export async function saveApprovalRule(
  bridge: HostBridge,
  workspaceId: string,
  rule: ApprovalRule,
  confirmed = false,
): Promise<void> {
  await bridge.call('security.rule.save', {
    rule,
    confirmed,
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
  confirmed = false,
): Promise<string> {
  const result = recordOf(
    await bridge.call('security.audit.export', {
      destination: 'file',
      confirmed,
      format,
      ...(workspaceId === '' ? {} : { workspaceId }),
    }),
    '安全审计导出',
  );
  if (typeof result['path'] !== 'string' || result['path'] === '') {
    throw new TypeError('后台未返回审计文件的保存路径，无法确认导出成功。请更新后台服务后重试。');
  }
  return result['path'];
}

export async function revealSecurityExports(bridge: HostBridge): Promise<void> {
  await bridge.call('security.audit.reveal-export', {});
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
  expectedRecords?: number,
  confirmed = false,
): Promise<void> {
  await bridge.call('security.audit.purge', { fromDay, toDay, expectedRecords, confirmed });
}
