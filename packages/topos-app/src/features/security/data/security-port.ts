import type { SecurityPort } from '@/features/security/model/security-port.js';

import type { ApprovalMode, ApprovalRule, SecurityAuditQuery } from '@topos/core/protocol';

import type { HostBridge } from '@/platform/host/host-bridge.js';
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
} from '@/features/security/data/security-commands.js';

export function createSecurityPort(bridge: HostBridge, workspaceId: string): SecurityPort {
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
