import type {
  ApprovalMode,
  ApprovalRule,
  EffectiveApprovalSettings,
  SecurityAuditPage,
  SecurityAuditQuery,
} from '@topos/core/protocol';

export interface SecurityOverview {
  readonly settings: EffectiveApprovalSettings;
  readonly userSettings: EffectiveApprovalSettings;
  readonly counts: { readonly allow: number; readonly deny: number; readonly external: number };
  readonly recentBlocked: SecurityAuditPage['items'];
}

export interface SecurityPort {
  readonly workspaceId?: string | undefined;
  readonly loadOverview: () => Promise<SecurityOverview>;
  readonly loadRules: () => Promise<readonly ApprovalRule[]>;
  readonly loadAudit: (query?: SecurityAuditQuery) => Promise<SecurityAuditPage>;
  readonly setMode: (
    scope: 'user' | 'workspace',
    mode: ApprovalMode,
  ) => Promise<EffectiveApprovalSettings>;
  readonly setHighRisk: (
    enabled: boolean,
    confirmed?: boolean,
  ) => Promise<EffectiveApprovalSettings>;
  readonly setRuleEnabled: (
    rule: ApprovalRule,
    enabled: boolean,
    confirmed?: boolean,
  ) => Promise<void>;
  readonly removeRule: (rule: ApprovalRule, confirmed?: boolean) => Promise<void>;
  readonly saveRule: (rule: ApprovalRule, confirmed?: boolean) => Promise<void>;
  readonly exportAudit: (format: 'jsonl' | 'csv', confirmed?: boolean) => Promise<string>;
  readonly revealExports: () => Promise<void>;
  readonly previewPurge: (
    fromDay: string,
    toDay: string,
  ) => Promise<{ readonly from: string; readonly to: string; readonly records: number }>;
  readonly purge: (
    fromDay: string,
    toDay: string,
    expectedRecords: number,
    confirmed?: boolean,
  ) => Promise<void>;
}
