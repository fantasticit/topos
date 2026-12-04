import type { ApprovalMatcher } from './requests.js';

export const APPROVAL_MODES = ['standard', 'strict', 'autonomous'] as const;
export type ApprovalMode = (typeof APPROVAL_MODES)[number];

export const APPROVAL_MODE_SOURCES = ['user-default', 'workspace-override'] as const;
export type ApprovalModeSource = (typeof APPROVAL_MODE_SOURCES)[number];

export const TOOL_EFFECTS = [
  'read',
  'write',
  'process',
  'external',
  'destructive',
  'unknown',
] as const;
export type ToolEffect = (typeof TOOL_EFFECTS)[number];

export interface ApprovalRule {
  readonly id: string;
  readonly effect: 'allow' | 'deny';
  readonly scope: 'user' | 'workspace' | 'session';
  readonly matcher: ApprovalMatcher;
  readonly enabled: boolean;
  readonly createdAt: string;
  readonly lastMatchedAt?: string | undefined;
  readonly matchCount?: number | undefined;
  /** 兼容旧数据的展示元信息，不是后台执行开关；长期规则始终适用于无人值守运行。 */
  readonly affectsUnattended?: boolean | undefined;
  /**
   * 这条规则是哪件工具的审批卡产生的。只由宿主在用户从卡上选定长期范围时盖上；手工新建、
   * 复制与提升得到的规则没有来源。缺省即「来源不明」，不参与匹配。
   */
  readonly origin?: { readonly toolName: string } | undefined;
}

export const APPROVAL_DECISION_SOURCES = [
  'hard-protection',
  'deny-rule',
  'allow-rule',
  'task-preapproval',
  'mode-policy',
  'user',
  'no-channel',
  'audit-failure',
] as const;
export type ApprovalDecisionSource = (typeof APPROVAL_DECISION_SOURCES)[number];

export interface ApprovalSettingsDocument {
  readonly mode?: ApprovalMode | undefined;
  readonly allowHighRiskPersistentGrants?: boolean | undefined;
  readonly auditRetentionDays?: number | undefined;
}

export interface EffectiveApprovalSettings {
  readonly mode: ApprovalMode;
  readonly modeSource: ApprovalModeSource;
  readonly allowHighRiskPersistentGrants: boolean;
  readonly auditRetentionDays: number;
}

export const SECURITY_AUDIT_EVENT_TYPES = [
  'approval.requested',
  'approval.resolved',
  'execution.resolved',
  'mode.changed',
  'rule.mutated',
  'sandbox.changed',
  'plugin.trust.changed',
  'audit.exported',
  'audit.cleared',
] as const;
export type SecurityAuditEventType = (typeof SECURITY_AUDIT_EVENT_TYPES)[number];

export interface SecurityAuditEvent {
  readonly id: string;
  readonly at: number;
  readonly type: SecurityAuditEventType;
  readonly workspaceId?: string | undefined;
  readonly sessionId?: string | undefined;
  readonly runId?: string | undefined;
  readonly callId?: string | undefined;
  readonly toolName?: string | undefined;
  readonly resourceKind?: string | undefined;
  readonly actionSummary: string;
  readonly targetSummary?: string | undefined;
  readonly targetMatcher?: ApprovalMatcher | undefined;
  readonly decision?: 'approved' | 'denied' | 'cancelled' | 'unavailable' | undefined;
  readonly decisionSource?: ApprovalDecisionSource | undefined;
  readonly matchedRuleId?: string | undefined;
  readonly matchedRuleIds?: readonly string[] | undefined;
  readonly rawInput?: unknown;
  readonly execution?: {
    readonly status: 'succeeded' | 'failed' | 'unknown';
    readonly code?: string | undefined;
    readonly exitCode?: number | null | undefined;
  };
  readonly chain?: readonly string[] | undefined;
  /** 审批由插件执行方发起时的请求方；`owner` 由宿主按端口身份盖章（与工具的 `owner` 同义）。主循环发起的没有这一格。 */
  readonly requester?: { readonly owner: string; readonly name: string } | undefined;
  /** 工具给出的「这一次要做什么」（单行、有长度上限），只在 `approval.requested` 上有。 */
  readonly action?: string | undefined;
}

export interface SecurityAuditQuery {
  readonly page?: number | undefined;
  readonly pageSize?: number | undefined;
  readonly from?: number | undefined;
  readonly to?: number | undefined;
  readonly workspaceId?: string | undefined;
  readonly sessionId?: string | undefined;
  readonly toolName?: string | undefined;
  readonly resourceKind?: string | undefined;
  readonly decision?: SecurityAuditEvent['decision'];
  readonly decisionSource?: ApprovalDecisionSource | undefined;
}

export interface SecurityAuditPage {
  readonly items: readonly SecurityAuditEvent[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}
