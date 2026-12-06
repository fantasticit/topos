import type {
  WorkspaceFileListing,
  WorkspaceFileRow,
} from '@/features/workspaces/model/workspace-files.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/**
 * 问宿主要一次清单。
 *
 * **失败一律抛，不吞成空表。** 这与 `host-commands.ts` 里 `loadAllArtifacts` 那条
 * 「拉不回来给空表」刻意相反：那一格空着的后果是资料库少一页，而这一格空着会被
 * 选择器画成一片正常的「这里还没有文件」。调用方据此把「读不出来」摆成一条明确的提示。
 */
export async function loadWorkspaceFiles(
  bridge: HostBridge,
  workspaceId: string,
): Promise<WorkspaceFileListing> {
  const reply = await bridge.call('workspace.files', { workspaceId });
  if (typeof reply !== 'object' || reply === null) {
    throw new Error('后台服务返回的工作区文件清单无法解析。');
  }
  const raw = reply as { files?: unknown; truncated?: unknown };
  return {
    files: Array.isArray(raw.files) ? raw.files.flatMap(workspaceFileRowOf) : [],
    truncated: raw.truncated === true,
  };
}

/**
 * 在整个工作区里按查询检索文件（宿主遵守 `.gitignore`、有上限与时限，按相关度排好）。
 * 失败照抛，理由同上。
 */
export async function searchWorkspaceFiles(
  bridge: HostBridge,
  workspaceId: string,
  query: string,
): Promise<readonly WorkspaceFileRow[]> {
  const reply = await bridge.call('workspace.files.search', { workspaceId, query });
  if (typeof reply !== 'object' || reply === null) {
    throw new Error('后台服务返回的工作区文件清单无法解析。');
  }
  const raw = reply as { files?: unknown };
  return Array.isArray(raw.files) ? raw.files.flatMap(workspaceFileRowOf) : [];
}

/**
 * 认不出来的那一行**整条丢掉**，不补默认值——半份记录进选择器就是一条指不到东西的路径。
 *
 * **只取 `path` 与 `name`。** 应答里还有 `bytes` 与 `modifiedAt`，但次序在宿主就排完了、
 * 选择器一行也只画名字与路径：解析下来没有任何一处读的字段，就是下一个人以为
 * 「有人在用」的那种账。要用它的那天再解析。
 */
function workspaceFileRowOf(raw: unknown): WorkspaceFileRow[] {
  if (typeof raw !== 'object' || raw === null) {
    return [];
  }
  const row = raw as Record<string, unknown>;
  const path = typeof row.path === 'string' ? row.path : '';
  const name = typeof row.name === 'string' ? row.name : '';
  return path === '' || name === '' ? [] : [{ path, name }];
}
