import type { WorkspaceContext } from '@topos/core';
import type { PluginControlContext, PluginWorkspaceAccess } from '@topos/plugin-node-api';
import { vi } from 'vitest';

/**
 * 团队控制面用例的平台 control 上下文：只给平台契约里的正当出口（选中工作区、`workspace.contextOf`、
 * 环境变量），不再拼一个「宿主」对象——控制面拿不到平台没签发的东西。
 */
export function teamControlContextOf(
  workspace: WorkspaceContext,
  options: {
    readonly workspaceId?: string | undefined;
    readonly environment?: Readonly<Record<string, string | undefined>>;
  } = {},
): PluginControlContext & { readonly contextOf: ReturnType<typeof vi.fn> } {
  const contextOf = vi.fn(async (_id: string) => workspace);
  const selected = 'workspaceId' in options ? options.workspaceId : 'w1';
  const access = { contextOf } as unknown as PluginWorkspaceAccess;
  return {
    home: '/home/fixture',
    environment: options.environment ?? {},
    ...(selected === undefined ? {} : { workspaceId: selected }),
    workspace: access,
    contextOf,
  };
}
