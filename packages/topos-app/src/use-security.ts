import { useMemo } from 'react';

import type { ApprovalMode, ApprovalRule, SecurityAuditQuery } from '@topos/core/protocol';

import type { HostBridge } from './host-bridge.js';
import {
  exportSecurityAudit,
  loadApprovalRules,
  loadSecurityAudit,
  loadSecurityOverview,
  previewAuditPurge,
  purgeAudit,
  removeApprovalRule,
  saveApprovalRule,
  setApprovalRuleEnabled,
  setHighRiskApproval,
  updateApprovalMode,
} from './security-commands.js';

export interface SecurityPort {
  readonly workspaceId?: string | undefined;
  readonly loadOverview: ReturnType<typeof portOf>['loadOverview'];
  readonly loadRules: ReturnType<typeof portOf>['loadRules'];
  readonly loadAudit: ReturnType<typeof portOf>['loadAudit'];
  readonly setMode: ReturnType<typeof portOf>['setMode'];
  readonly setHighRisk: ReturnType<typeof portOf>['setHighRisk'];
  readonly setRuleEnabled: ReturnType<typeof portOf>['setRuleEnabled'];
  readonly removeRule: ReturnType<typeof portOf>['removeRule'];
  readonly saveRule: ReturnType<typeof portOf>['saveRule'];
  readonly exportAudit: ReturnType<typeof portOf>['exportAudit'];
  readonly previewPurge: ReturnType<typeof portOf>['previewPurge'];
  readonly purge: ReturnType<typeof portOf>['purge'];
}

function portOf(bridge: HostBridge, workspaceId: string) {
  return {
    workspaceId,
    loadOverview: () => loadSecurityOverview(bridge, workspaceId),
    loadRules: () => loadApprovalRules(bridge, workspaceId),
    loadAudit: (query?: SecurityAuditQuery) => loadSecurityAudit(bridge, workspaceId, query),
    setMode: (scope: 'user' | 'workspace', mode: ApprovalMode) =>
      updateApprovalMode(bridge, workspaceId, scope, mode),
    setHighRisk: (enabled: boolean) => setHighRiskApproval(bridge, workspaceId, enabled),
    setRuleEnabled: (rule: ApprovalRule, enabled: boolean) =>
      setApprovalRuleEnabled(bridge, workspaceId, rule, enabled),
    removeRule: (rule: ApprovalRule) => removeApprovalRule(bridge, workspaceId, rule),
    saveRule: (rule: ApprovalRule) => saveApprovalRule(bridge, workspaceId, rule),
    exportAudit: (format: 'jsonl' | 'csv') => exportSecurityAudit(bridge, workspaceId, format),
    previewPurge: (fromDay: string, toDay: string) => previewAuditPurge(bridge, fromDay, toDay),
    purge: (fromDay: string, toDay: string) => purgeAudit(bridge, fromDay, toDay),
  };
}

export function useSecurity(
  bridge: HostBridge | undefined,
  workspaceId: string,
): SecurityPort | undefined {
  return useMemo(
    () => (bridge === undefined ? undefined : portOf(bridge, workspaceId)),
    [bridge, workspaceId],
  );
}
