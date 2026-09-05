import {
  APPROVAL_MODES,
  type BoundaryViolation,
  type ApprovalMode,
  type ApprovalRule,
  type ApprovalSettingsDocument,
  type SecurityAuditQuery,
} from '@topos/core';

import { HostError, failWorkspace } from './errors.js';
import type { ToposHost } from './host.js';
import { asRecord, optionalString, requiredBoolean, requiredString } from './json-rpc.js';
import { revealSecurityExports, saveSecurityExport } from './security-export.js';

export const SECURITY_METHODS = [
  'security.overview',
  'security.rules',
  'security.settings.update',
  'security.rule.save',
  'security.rule.enable',
  'security.rule.delete',
  'security.audit.query',
  'security.audit.export',
  'security.audit.reveal-export',
  'security.audit.purge-preview',
  'security.audit.purge',
] as const;

export async function recordLegacyMcpAuthorization(
  host: ToposHost,
  sessionId: string,
  violation: Extract<BoundaryViolation, { readonly kind: 'host.tool' }>,
): Promise<void> {
  await host.security.noteGovernance({
    type: 'mcp.authorization.changed',
    workspaceId: host.sessions.require(sessionId).workspaceId,
    sessionId,
    toolName: violation.tool,
    resourceKind: 'external-tool',
    actionSummary: '保存旧版 MCP 工作区授权',
    targetSummary: JSON.stringify({ tool: violation.tool, address: violation.address }),
  });
}

function approvalModeOf(value: unknown): ApprovalMode | undefined {
  if (value === undefined) {
    return undefined;
  }
  const found = APPROVAL_MODES.find((mode) => mode === value);
  if (found === undefined) {
    throw new HostError('INVALID_PARAMS', '审批模式只能是标准、严格或自主。', {
      rpcCode: -32602,
    });
  }
  return found;
}

function optionalNumber(params: Record<string, unknown>, key: string): number | undefined {
  const value = params[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new HostError('INVALID_PARAMS', `${key} 必须是有限数字。`, { rpcCode: -32602 });
  }
  return value;
}

function scopeOf(params: Record<string, unknown>): 'user' | 'workspace' {
  const scope = requiredString(params, 'scope');
  if (scope !== 'user' && scope !== 'workspace') {
    throw new HostError('INVALID_PARAMS', 'scope 只能是 user 或 workspace。', {
      rpcCode: -32602,
    });
  }
  return scope;
}

function ruleOf(params: Record<string, unknown>): ApprovalRule {
  const raw = asRecord(params['rule'], 'rule');
  const matcher = asRecord(raw['matcher'], 'rule.matcher');
  if (
    typeof raw['id'] !== 'string' ||
    (raw['effect'] !== 'allow' && raw['effect'] !== 'deny') ||
    (raw['scope'] !== 'user' && raw['scope'] !== 'workspace') ||
    typeof raw['enabled'] !== 'boolean' ||
    typeof raw['createdAt'] !== 'string' ||
    typeof matcher['kind'] !== 'string'
  ) {
    throw new HostError('INVALID_PARAMS', '审批规则结构不完整。', { rpcCode: -32602 });
  }
  return raw as unknown as ApprovalRule;
}

function auditQueryOf(params: Record<string, unknown>): SecurityAuditQuery {
  return {
    ...(optionalNumber(params, 'page') === undefined
      ? {}
      : { page: optionalNumber(params, 'page') }),
    ...(optionalNumber(params, 'pageSize') === undefined
      ? {}
      : { pageSize: optionalNumber(params, 'pageSize') }),
    ...(optionalNumber(params, 'from') === undefined
      ? {}
      : { from: optionalNumber(params, 'from') }),
    ...(optionalNumber(params, 'to') === undefined ? {} : { to: optionalNumber(params, 'to') }),
    ...Object.fromEntries(
      [
        'workspaceId',
        'sessionId',
        'toolName',
        'resourceKind',
        'decision',
        'decisionSource',
      ].flatMap((key) => {
        const value = optionalString(params, key);
        return value === undefined ? [] : [[key, value]];
      }),
    ),
  } as SecurityAuditQuery;
}

function dayRange(params: Record<string, unknown>): { readonly from: string; readonly to: string } {
  const from = requiredString(params, 'fromDay');
  const to = requiredString(params, 'toDay');
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(from) || !/^\d{4}-\d{2}-\d{2}$/u.test(to) || from > to) {
    throw new HostError('INVALID_PARAMS', '审计清理必须提供有效且有序的 UTC 日期范围。', {
      rpcCode: -32602,
    });
  }
  return { from, to };
}

async function updateSettings(host: ToposHost, params: Record<string, unknown>) {
  const scope = scopeOf(params);
  const workspaceId = optionalString(params, 'workspaceId');
  const mode = approvalModeOf(params['mode']);
  const highRisk = params['allowHighRiskPersistentGrants'];
  const retention = optionalNumber(params, 'auditRetentionDays');
  if (highRisk !== undefined && typeof highRisk !== 'boolean') {
    throw new HostError('INVALID_PARAMS', '高风险长期授权开关必须是布尔值。', {
      rpcCode: -32602,
    });
  }
  if (highRisk === true && params['confirmed'] !== true) {
    throw new HostError('CONFIRMATION_REQUIRED', '开启高风险长期授权需要二次确认。');
  }
  const value: ApprovalSettingsDocument = {
    ...(mode === undefined ? {} : { mode }),
    ...(scope === 'user' && typeof highRisk === 'boolean'
      ? { allowHighRiskPersistentGrants: highRisk }
      : {}),
    ...(scope === 'user' && retention !== undefined ? { auditRetentionDays: retention } : {}),
  };
  await host.security.writeSettings(workspaceId, scope, value);
  return host.security.settings(workspaceId);
}

async function overview(host: ToposHost, workspaceId?: string) {
  const [settings, rules, recent] = await Promise.all([
    host.security.settings(workspaceId),
    host.security.rules(workspaceId),
    host.security.audit.query({
      ...(workspaceId === undefined ? {} : { workspaceId }),
      decision: 'denied',
      pageSize: 5,
    }),
  ]);
  return {
    settings,
    counts: {
      allow: rules.filter((rule) => rule.enabled && rule.effect === 'allow').length,
      deny: rules.filter((rule) => rule.enabled && rule.effect === 'deny').length,
      external: rules.filter((rule) => rule.enabled && rule.matcher.kind === 'external-tool')
        .length,
    },
    recentBlocked: recent.items,
  };
}

export async function handleSecurity(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const workspaceId = optionalString(params, 'workspaceId');
  const requestedScope = method === 'security.rule.save' ? ruleOf(params).scope : params['scope'];
  if (requestedScope === 'workspace' && !workspaceId) {
    failWorkspace();
  }
  if (method === 'security.overview') {
    return overview(host, workspaceId);
  }
  if (method === 'security.rules') {
    return host.security.rules(workspaceId);
  }
  if (method === 'security.settings.update') {
    return updateSettings(host, params);
  }
  if (method.startsWith('security.rule.')) {
    return mutateRule(host, method, params, workspaceId);
  }
  if (method === 'security.audit.query') {
    return host.security.audit.query(auditQueryOf(params));
  }
  if (method === 'security.audit.export') {
    if (params['format'] === 'jsonl' && params['confirmed'] !== true) {
      throw new HostError('CONFIRMATION_REQUIRED', '完整原文可能包含敏感入参，请确认后导出。');
    }
    return exportAudit(host, params);
  }
  if (method === 'security.audit.reveal-export') {
    return revealSecurityExports(host);
  }
  const range = dayRange(params);
  if (method === 'security.audit.purge-preview') {
    return host.security.audit.previewPurge(range.from, range.to);
  }
  if (params['confirmed'] !== true) {
    throw new HostError('CONFIRMATION_REQUIRED', '清理安全审计记录需要二次确认。');
  }
  const records = optionalNumber(params, 'expectedRecords');
  if (records === undefined || !Number.isInteger(records) || records < 0) {
    throw new HostError('CONFIRMATION_REQUIRED', '请先预览清理范围，再确认记录数量。');
  }
  return host.security.audit.purgeDays(range.from, range.to, records);
}

async function exportAudit(host: ToposHost, params: Record<string, unknown>) {
  const format = requiredString(params, 'format');
  if (format !== 'jsonl' && format !== 'csv') {
    throw new HostError('INVALID_PARAMS', '审计导出格式只能是 JSONL 或 CSV。');
  }
  const query = auditQueryOf(params);
  const content =
    format === 'jsonl'
      ? await host.security.audit.exportJsonl(query)
      : await host.security.audit.exportCsv(query);
  return params['destination'] === 'file'
    ? saveSecurityExport(host, format, content)
    : { format, content };
}

async function mutateRule(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
  workspaceId: string | undefined,
): Promise<unknown> {
  if (method === 'security.rule.save') {
    const rule = ruleOf(params);
    if (rule.scope === 'user' && rule.effect === 'allow' && params['confirmed'] !== true) {
      throw new HostError(
        'CONFIRMATION_REQUIRED',
        '创建用户级允许规则需要确认变更前后的授权范围。',
      );
    }
    await host.security.saveRule(rule, workspaceId);
    return { ok: true };
  }
  if (method === 'security.rule.enable') {
    const ruleId = requiredString(params, 'ruleId');
    const scope = scopeOf(params);
    const enabled = requiredBoolean(params, 'enabled');
    const rule = (await host.security.rules(workspaceId)).find(
      (item) => item.id === ruleId && item.scope === scope,
    );
    if (rule?.effect === 'deny' && !enabled && params['confirmed'] !== true) {
      throw new HostError('CONFIRMATION_REQUIRED', '停用拒绝规则需要确认变更前后的保护范围。');
    }
    return host.security.setRuleEnabled(ruleId, scope, enabled, workspaceId);
  }
  if (method === 'security.rule.delete') {
    const rule = (await host.security.rules(workspaceId)).find(
      (item) => item.id === params['ruleId'] && item.scope === params['scope'],
    );
    if (rule?.effect === 'deny' && params['confirmed'] !== true) {
      throw new HostError('CONFIRMATION_REQUIRED', '撤销拒绝规则需要确认变更前后的保护范围。');
    }
    return {
      ok: await host.security.deleteRule(
        requiredString(params, 'ruleId'),
        scopeOf(params),
        workspaceId,
      ),
    };
  }
  throw new HostError('INVALID_PARAMS', '无法识别的规则操作。');
}
