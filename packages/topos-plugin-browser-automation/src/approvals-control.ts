/**
 * 「已授权的网站」的 control：列出与撤销（本 change 初稿 v1 的 S6）。
 *
 * - 数据只来自平台的工具审批规则端口（`context.toolApprovals`，清单声明 `toolApprovalAccess`）；
 *   插件自己不记授权。端口缺席（旧宿主或未签发）以错误收场，由设置页按读取失败提示。
 * - 只交出允许规则，且范围是工作区或任务、目标是站点的；拒绝规则与用户级规则没有已批文字，
 *   不交出。任务还没有标题时同样没有已批文字，这一行不交出。
 * - 排序由这里定：按授权时间新的在前（端口不保证顺序）。
 * - 撤销原样转给端口，只认界面给的那个句柄；端口答不成就答不成。
 */
import { ControlError } from '@topos/core/plugin-control';
import {
  controlContribution,
  type PluginControlContext,
  type PluginToolApprovalAccess,
  type PluginToolApprovalRule,
} from '@topos/plugin-node-api';
import { originOfMatcher } from './authority/site.js';
import {
  SITES_LIST,
  SITES_METHODS,
  type SiteGrant,
  type SiteGrantList,
  type SiteGrantScope,
  type SiteRevokeResult,
} from './settings-methods.js';

function accessOf(context: PluginControlContext): PluginToolApprovalAccess {
  if (context.toolApprovals === undefined) {
    throw new ControlError('PLUGIN_TOOL_APPROVALS_UNAVAILABLE', 'tool approvals are unavailable');
  }
  return context.toolApprovals;
}

function scopeOf(rule: PluginToolApprovalRule): SiteGrantScope | undefined {
  if (rule.scope === 'workspace' && rule.workspace?.name) {
    return { kind: 'workspace', name: rule.workspace.name };
  }
  if (rule.scope === 'session' && rule.session?.title) {
    return { kind: 'task', title: rule.session.title };
  }
  return undefined;
}

/** 一条规则能不能成为一行；不能就没有。 */
function grantOf(rule: PluginToolApprovalRule): SiteGrant | undefined {
  if (rule.effect !== 'allow') {
    return undefined;
  }
  const site = originOfMatcher(rule.matcher);
  const scope = scopeOf(rule);
  return site === undefined || scope === undefined ? undefined : { id: rule.id, site, scope };
}

async function list(access: PluginToolApprovalAccess): Promise<SiteGrantList> {
  const rules = [...(await access.list())].sort(
    (left, right) =>
      right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id),
  );
  return { grants: rules.flatMap((rule) => grantOf(rule) ?? []) };
}

async function revoke(
  access: PluginToolApprovalAccess,
  params: Record<string, unknown>,
): Promise<SiteRevokeResult> {
  const id = params.id;
  if (typeof id !== 'string' || id === '') {
    throw new ControlError('INVALID_PARAMS', 'id must be a non-empty string', { rpcCode: -32602 });
  }
  return { revoked: await access.revoke(id) };
}

export function createApprovalsControl() {
  return controlContribution(
    SITES_METHODS,
    async (context, method, params): Promise<SiteGrantList | SiteRevokeResult> => {
      const access = accessOf(context);
      return method === SITES_LIST ? list(access) : revoke(access, params);
    },
  );
}
