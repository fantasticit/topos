import {
  listWorkspaceIds,
  openWorkspaceContext,
  readSystemConfig,
  workspaceEntryOf,
  type ProcessContext,
  type WorkspaceContext,
} from '@topos/core';
import type { PluginWorkspaceReader } from '@topos/plugin-node-api';

export interface CliWorkspaceReader extends PluginWorkspaceReader {
  /** 命令结束时回收本端口打开过的所有工作区上下文。 */
  close(): void;
}

/**
 * CLI 组合根签发给插件命令的工作区只读端口。
 *
 * 「哪些工作区可见」的事实只有一处：用户级系统配置里的隐藏标记 + 工作区清单枚举，与桌面宿主
 * 的 `listWorkspaces` 同一判据。插件不得自己 readdir 平台目录布局去猜工作区。
 */
export function createCliWorkspaceReader(
  runtime: ProcessContext,
  userId: string,
): CliWorkspaceReader {
  const opened = new Map<string, WorkspaceContext>();
  const contextOf = async (workspaceId: string): Promise<WorkspaceContext> => {
    const cached = opened.get(workspaceId);
    if (cached !== undefined) {
      return cached;
    }
    const context = await openWorkspaceContext(runtime, {
      userId,
      workspaceId,
      createIfMissing: false,
    });
    opened.set(workspaceId, context);
    return context;
  };
  return Object.freeze({
    async list() {
      const config = await readSystemConfig(runtime.docs);
      const rows: { id: string; name: string }[] = [];
      for (const id of await listWorkspaceIds(runtime, userId)) {
        const entry = workspaceEntryOf(config, id);
        if (entry?.hidden === true) {
          continue;
        }
        rows.push({ id, name: entry?.name ?? (await contextOf(id)).manifest.name });
      }
      return rows;
    },
    rootOf: async (workspaceId: string) => (await contextOf(workspaceId)).scope.root,
    contextOf,
    close() {
      for (const context of opened.values()) {
        context.dispose();
      }
      opened.clear();
    },
  });
}
