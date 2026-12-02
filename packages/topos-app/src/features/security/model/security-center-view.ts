import type {
  ApprovalMatcher,
  ApprovalMode,
  ApprovalRule,
  SecurityAuditEvent,
} from '@topos/core/protocol';

export const APPROVAL_MODE_LABELS: Readonly<Record<ApprovalMode, string>> = {
  standard: '标准',
  strict: '严格',
  autonomous: '自主',
};

export const MODE_SOURCE_LABELS = {
  'user-default': '用户默认设置',
  'workspace-override': '当前工作区设置',
} as const;

export function approvalTargetLabel(matcher: ApprovalMatcher): string {
  if (matcher.kind === 'path') {
    return `${matcher.access === 'read' ? '读取' : '写入'} · ${matcher.root}`;
  }
  if (matcher.kind === 'command') {
    return `${matcher.shell} · ${matcher.cwd} · SHA-256 ${matcher.commandHash}`;
  }
  if (matcher.kind === 'command-pattern') {
    return `${matcher.patterns.join(' / ')} · ${matcher.shell} · ${matcher.cwd} · ${matcher.sandboxMode}`;
  }
  if (matcher.kind === 'network') {
    return `${matcher.protocol.replace(/:$/u, '')}://${matcher.host}:${matcher.port}`;
  }
  if (matcher.kind === 'external-tool') {
    return [matcher.provider, matcher.service, matcher.tool ?? '整项服务']
      .filter(Boolean)
      .join(' · ');
  }
  if (matcher.kind === 'bulk-delete') {
    return `${matcher.root} · 最多 ${matcher.maxCount} 项`;
  }
  if (matcher.kind === 'quota') {
    return `${matcher.resource} · 上限 ${matcher.max}`;
  }
  if (matcher.kind === 'tool') {
    return `${matcher.toolId} · 文件访问范围 ${matcher.sandboxMode}`;
  }
  return `${matcher.toolId} · 完整入参 SHA-256 ${matcher.inputHash}`;
}

export function approvalResourceLabel(kind: ApprovalMatcher['kind']): string {
  return {
    path: '文件',
    command: 'Shell',
    'command-pattern': 'Shell 通配',
    network: '网络',
    'external-tool': '外部工具',
    'bulk-delete': '批量删除',
    quota: '配额',
    'exact-call': '未知工具调用',
    tool: '整个工具',
  }[kind];
}

export function approvalDecisionLabel(event: SecurityAuditEvent): string {
  if (event.decision === undefined) {
    return '未记录审批结论';
  }
  return {
    approved: '已批准',
    denied: '已拒绝',
    cancelled: '已取消',
    unavailable: '无应答通道',
  }[event.decision];
}

export function copiedRule(rule: ApprovalRule, scope: 'user' | 'workspace'): ApprovalRule {
  return {
    ...rule,
    id: `rule-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    scope,
    enabled: true,
    createdAt: new Date().toISOString(),
    matchCount: 0,
    lastMatchedAt: undefined,
  };
}
