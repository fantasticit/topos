import type { PermissionCategory, PermissionRequest } from '@topos/core/protocol';

export type ApprovalCandidate = NonNullable<PermissionRequest['candidates']>[number];
type Target = NonNullable<PermissionRequest['target']>;

/** 执行方申请的动作类别 → 卡片标题。标题只由平台按类别给出，不用执行方自带的展示名。 */
export const PERMISSION_CATEGORY_TITLES: Readonly<Record<PermissionCategory, string>> = {
  command: '执行命令',
  'file-write': '写入文件',
  network: '访问网络',
  tool: '调用工具',
  'command-input': '向运行中的命令发送输入',
};

/**
 * 卡头「权限审批 · {标题}」里的标题：带类别的按类别取；不带类别（平台主循环）或类别来自更新的
 * 对端、本端不认识时，取工具的展示名，没有展示名才沿用工具名。
 */
export function approvalTitle(request: PermissionRequest): string | undefined {
  const category = request.category;
  return category !== undefined && Object.hasOwn(PERMISSION_CATEGORY_TITLES, category)
    ? PERMISSION_CATEGORY_TITLES[category]
    : (request.toolTitle ?? request.toolName);
}

export function approvalModeLabel(mode: PermissionRequest['approvalMode']): string {
  return { standard: '标准审批', strict: '严格审批', autonomous: '自主审批' }[mode ?? 'standard'];
}

export function approvalTargetLabel(target: Target): string {
  switch (target.kind) {
    case 'path':
      return `${target.root}（${target.access === 'read' ? '读取' : '写入'}）`;
    case 'command':
    case 'command-pattern':
      return `${target.cwd} · ${target.shell} · ${sandboxLabel(target.sandboxMode)}`;
    case 'network':
      return `${target.protocol}://${target.host}:${String(target.port)}`;
    case 'external-tool':
      return [target.provider, target.service, target.tool ?? '整项服务']
        .filter(Boolean)
        .join(' / ');
    case 'bulk-delete':
      return `${target.root}（最多 ${String(target.maxCount)} 项）`;
    case 'quota':
      return `${target.resource} ≤ ${String(target.max)}`;
    case 'exact-call':
      return `${target.toolId}（完整入参完全相同的调用）`;
    case 'tool':
      return `${target.toolId}（${sandboxLabel(target.sandboxMode)}）`;
  }
}

function sandboxLabel(mode: Extract<Target, { kind: 'command' }>['sandboxMode']): string {
  return { 'danger-full-access': '完全访问', 'read-only': '只读', 'workspace-write': '工作区写入' }[
    mode
  ];
}

export function approvalViolationTarget(violation: PermissionRequest['violation']): string {
  switch (violation.kind) {
    case 'path.outside':
      return violation.path;
    case 'path.changed':
      return violation.currentPath;
    case 'command.exact':
      return violation.cwd;
    case 'network.egress':
      return violation.host;
    case 'delete.bulk':
      return violation.root ?? violation.paths.join('\n');
    case 'host.tool':
      return violation.address ?? violation.tool;
    case 'quota':
      return `${violation.resource}: ${String(violation.requested)}`;
    case 'tool.side-effect':
    case 'tool.unknown-side-effect':
      return violation.tool;
  }
}

export function approvalCandidateLabel(candidate: ApprovalCandidate): string {
  if (candidate.scope === 'call') {
    return candidate.action === 'deny' ? '拒绝本次' : '允许一次';
  }
  const action = candidate.action === 'deny' ? '拒绝' : '允许';
  const scope = candidate.scope === 'session' ? '本次任务期间' : '当前工作区始终';
  const matcher = candidate.matcher;
  if (matcher?.kind === 'command') {
    return `${scope}${action}相同命令`;
  }
  if (matcher?.kind === 'command-pattern') {
    return `${scope}${action}匹配命令`;
  }
  if (matcher?.kind === 'external-tool') {
    return `${scope}${action}${matcher.tool === undefined ? '整项服务' : '此工具'}`;
  }
  /*
   * **把工具名写进来，不写"此类操作"。**
   *
   * 这一档是所有候选里最宽的一个——它放行的是这个工具在这次任务里的全部调用。
   * 用户按下它之前必须知道自己放行的是什么，而"允许此类操作"这句话什么都没说
   * （`control/rules/user-facing-copy.md`：判据是读完知不知道下一步会发生什么）。
   */
  if (matcher?.kind === 'tool') {
    return `${scope}不再询问 ${matcher.toolId}`;
  }
  return `${scope}${action}此类操作`;
}

export function approvalCandidateRange(candidate: ApprovalCandidate, target?: Target): string {
  const matcher = candidate.matcher ?? target;
  const parts = matcher === undefined ? [] : [approvalTargetLabel(matcher)];
  if (matcher?.kind === 'command') {
    parts.push('仅限上述精确命令');
  }
  if (matcher?.kind === 'command-pattern') {
    parts.push('参数可变，不限制文件路径');
  }
  if (matcher?.kind === 'tool') {
    // 两句都要：一句说清放行到什么份上，一句说清**没有**放行什么。
    parts.push('该工具的全部调用', '沙箱边界与拒绝规则仍然生效');
  }
  if (matcher?.kind === 'path' && candidate.scope !== 'call') {
    parts.push('包含子目录');
  }
  if (candidate.scope === 'call') {
    parts.push('仅本次调用，不创建规则');
  }
  if (candidate.scope === 'session') {
    parts.push('仅本次任务');
  }
  if (candidate.scope === 'workspace') {
    parts.push('含后台任务；可在安全中心撤销');
  }
  return parts.join('；');
}
