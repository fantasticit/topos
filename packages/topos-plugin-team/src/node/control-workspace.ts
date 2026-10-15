import type { WorkspaceContext } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

/**
 * 团队插件控制面的工作区解析：显式 `workspaceId` 优先，否则用平台上下文里当前选中的那个；
 * 工作区上下文只经平台的 `workspace.contextOf` 出口取得——控制面不持有任何宿主对象。
 */
export async function controlWorkspaceOf(
  context: Pick<PluginControlContext, 'workspaceId' | 'workspace'>,
  params: Record<string, unknown>,
): Promise<WorkspaceContext> {
  const explicit = params.workspaceId;
  if (explicit !== undefined && (typeof explicit !== 'string' || explicit.trim() === '')) {
    throw new ControlError('INVALID_PARAMS', 'workspaceId 必须是非空字符串。', {
      rpcCode: -32602,
    });
  }
  const id = explicit ?? context.workspaceId;
  const contextOf = context.workspace?.contextOf;
  if (id === undefined || id === '' || contextOf === undefined) {
    throw new ControlError('WORKSPACE_REQUIRED', '请先选择一个工作空间后重试。');
  }
  return contextOf(id);
}
