import { useMemo } from 'react';

import type { ApprovalMode, ApprovalRule, SecurityAuditQuery } from '@topos/core/protocol';

import type { HostBridge } from './host-bridge.js';
import {
  exportSecurityAudit,
  revealSecurityExports,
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
  readonly revealExports: ReturnType<typeof portOf>['revealExports'];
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
    setHighRisk: (enabled: boolean, confirmed = false) =>
      setHighRiskApproval(bridge, workspaceId, enabled, confirmed),
    setRuleEnabled: (rule: ApprovalRule, enabled: boolean, confirmed = false) =>
      setApprovalRuleEnabled(bridge, workspaceId, rule, enabled, confirmed),
    removeRule: (rule: ApprovalRule, confirmed = false) =>
      removeApprovalRule(bridge, workspaceId, rule, confirmed),
    saveRule: (rule: ApprovalRule, confirmed = false) =>
      saveApprovalRule(bridge, workspaceId, rule, confirmed),
    exportAudit: (format: 'jsonl' | 'csv', confirmed = false) =>
      exportSecurityAudit(bridge, workspaceId, format, confirmed),
    revealExports: () => revealSecurityExports(bridge),
    previewPurge: (fromDay: string, toDay: string) => previewAuditPurge(bridge, fromDay, toDay),
    purge: (fromDay: string, toDay: string, expectedRecords: number, confirmed = false) =>
      purgeAudit(bridge, fromDay, toDay, expectedRecords, confirmed),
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
