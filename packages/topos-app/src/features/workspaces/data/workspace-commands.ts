import { asWorkspace } from '@/features/workspaces/data/workspaces-parse.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

export async function ensureWorkspace(
  bridge: HostBridge,
  currentId: string,
  workspaces: readonly ListedWorkspace[],
): Promise<ListedWorkspace> {
  if (currentId !== '') {
    const known = workspaces.find((item) => item.id === currentId);
    if (known !== undefined) {
      await bridge.call('workspace.select', { workspaceId: known.id });
      return known;
    }
  }
  if (workspaces[0] !== undefined) {
    await bridge.call('workspace.select', { workspaceId: workspaces[0].id });
    return workspaces[0];
  }
  const created = asWorkspace(
    await bridge.call('workspace.create', { workspaceId: 'main', name: 'main' }),
  );
  await bridge.call('workspace.select', { workspaceId: created.id });
  return created;
}

/**
 * 在系统文件管理器里打开一个**工作区的文件夹**。
 *
 * 同上，**只传标识**：根目录在哪由后台说了算（用户建工作区时可以把它落在任何地方），
 * 界面既不知道、也不该拿着一个路径去要求打开它。
 *
 * **失败要说出口**：这是用户按下去的一次动作，什么都不发生比报错更难查——目录被挪走、
 * 所在磁盘没挂上，都是他能据以行动的信息。
 */
export async function revealWorkspace(bridge: HostBridge, workspaceId: string): Promise<void> {
  await bridge.call('workspace.reveal', { workspaceId });
}
