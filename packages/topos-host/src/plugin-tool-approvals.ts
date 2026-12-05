import { randomUUID } from 'node:crypto';

import { foldSessionApprovalRules, openSessionContext, type ApprovalRule } from '@topos/core';
import type { PluginToolApprovalAccess, PluginToolApprovalRule } from '@topos/plugin-node-api';

import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';
import { readSessionLog } from './session-logs.js';
import { listVisibleWorkspaces, type ListedWorkspace } from './workspace-registry.js';

/** 列出的一条连同它住在哪里；撤销按这份位置走，不解析交给插件的句柄。 */
interface LocatedRule {
  readonly view: PluginToolApprovalRule;
  readonly rule: ApprovalRule;
  readonly workspaceId?: string | undefined;
  readonly sessionId?: string | undefined;
}

/** 调用方受信清单里声明的工具名；清单没有声明端口即无。 */
function declaredToolsOf(host: ToposHost, owner: string): ReadonlySet<string> | undefined {
  const manifest = pluginCatalogOf(host).find((entry) => entry.manifest.id === owner)?.manifest;
  if (manifest?.declares.toolApprovalAccess !== true) {
    return undefined;
  }
  return new Set(manifest.declares.tools.map((tool) => tool.id));
}

function located(
  rule: ApprovalRule,
  toolName: string,
  workspace: ListedWorkspace | undefined,
  session?: { readonly id: string; readonly title?: string | undefined },
): LocatedRule {
  const view: PluginToolApprovalRule = Object.freeze({
    id: [rule.scope, workspace?.id ?? '', session?.id ?? '', rule.id].join('/'),
    effect: rule.effect,
    scope: rule.scope,
    matcher: rule.matcher,
    toolName,
    createdAt: rule.createdAt,
    ...(workspace === undefined ? {} : { workspace: { id: workspace.id, name: workspace.name } }),
    ...(session === undefined ? {} : { session }),
  });
  return { view, rule, workspaceId: workspace?.id, sessionId: session?.id };
}

/** 来源工具在调用方清单里、且仍生效的规则才归它。 */
function ownedBy(tools: ReadonlySet<string>) {
  return (rule: ApprovalRule): rule is ApprovalRule & { origin: { toolName: string } } =>
    rule.enabled && rule.origin !== undefined && tools.has(rule.origin.toolName);
}

async function sessionRulesOf(
  host: ToposHost,
  workspace: ListedWorkspace,
  owned: ReturnType<typeof ownedBy>,
): Promise<readonly LocatedRule[]> {
  const out: LocatedRule[] = [];
  // 任务列表本身不含已归档的任务；每次列举都把各任务的日志完整重放一遍（成本见 PA5 的实测记录）。
  for (const session of await host.listSessions(workspace.id)) {
    const records = await readSessionLog(host, workspace.id, session.sessionId);
    const rules = foldSessionApprovalRules(records.map((record) => record.value)).filter(owned);
    const ref = {
      id: session.sessionId,
      ...(session.title === undefined ? {} : { title: session.title }),
    };
    out.push(...rules.map((rule) => located(rule, rule.origin.toolName, workspace, ref)));
  }
  return out;
}

async function locateRules(
  host: ToposHost,
  tools: ReadonlySet<string>,
): Promise<readonly LocatedRule[]> {
  const owned = ownedBy(tools);
  const out: LocatedRule[] = (await host.security.rules(undefined))
    .filter(owned)
    .map((rule) => located(rule, rule.origin.toolName, undefined));
  for (const workspace of await listVisibleWorkspaces(host)) {
    const rules = (await host.security.rules(workspace.id))
      .filter((rule) => rule.scope === 'workspace')
      .filter(owned);
    out.push(...rules.map((rule) => located(rule, rule.origin.toolName, workspace)));
    out.push(...(await sessionRulesOf(host, workspace, owned)));
  }
  return out;
}

/**
 * 任务范围的规则住在会话日志里：追加一条撤销裁决（`ruleActive: false`、同一规则标识），折叠即删除；
 * 策略每次裁决都重读，正在运行的任务也即时生效。审批编号另起，不与原请求的投影相混。
 */
async function revokeSessionRule(
  host: ToposHost,
  rule: ApprovalRule,
  workspaceId: string,
  sessionId: string,
): Promise<void> {
  const workspace = await host.workspaceOf(workspaceId);
  const context = openSessionContext(workspace, { sessionId });
  try {
    await context.log.append([
      {
        type: 'approval.resolved',
        approvalId: randomUUID(),
        auditId: randomUUID(),
        decision: 'rejected',
        source: 'user',
        matchedRuleId: rule.id,
        actualScope: rule.matcher,
        ruleScope: 'session',
        ruleActive: false,
        at: Date.now(),
      },
    ]);
  } finally {
    context.dispose();
  }
  // 与规则库删除时存储层自动写的那条同形。
  await host.security.noteGovernance({
    type: 'rule.mutated',
    workspaceId,
    sessionId,
    resourceKind: rule.matcher.kind,
    actionSummary: '撤销审批规则',
    targetSummary: JSON.stringify({ before: rule, after: null }),
    targetMatcher: rule.matcher,
    matchedRuleId: rule.id,
  });
}

async function revokeLocated(host: ToposHost, found: LocatedRule): Promise<boolean> {
  const { rule, workspaceId, sessionId } = found;
  if (sessionId !== undefined && workspaceId !== undefined) {
    await revokeSessionRule(host, rule, workspaceId, sessionId);
    return true;
  }
  return host.security.deleteRule(
    rule.id,
    rule.scope === 'user' ? 'user' : 'workspace',
    workspaceId,
  );
}

/**
 * 插件的工具审批规则端口：只看得见、撤得掉来源工具在自己受信清单里的规则。清单没有声明
 * `declares.toolApprovalAccess` 的插件拿不到端口。归属每次现算，句柄只在本次列举的结果里认。
 */
export function createPluginToolApprovalAccess(
  host: ToposHost,
  owner: string | undefined,
): PluginToolApprovalAccess | undefined {
  const tools = owner === undefined ? undefined : declaredToolsOf(host, owner);
  if (tools === undefined) {
    return undefined;
  }
  return Object.freeze({
    list: async () => (await locateRules(host, tools)).map((one) => one.view),
    async revoke(id: string) {
      const found = (await locateRules(host, tools)).find((one) => one.view.id === id);
      return found === undefined ? false : revokeLocated(host, found);
    },
  });
}
