import type { AppAction } from './app-state.js';
import type { LiveAction } from './live-state.js';
import { startSession } from '@/features/conversation/data/index.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { callPluginControl } from '@/platform/host/plugin-control.js';
import { serializeMention } from '@/shared/lib/mention.js';

/** 文件准备与创建失败均留在文件页，只有新会话建立成功才消费引用。 */
export async function composeLibraryTask(
  rows: readonly LibraryRow[],
  bridge: HostBridge | undefined,
  workspaceId: string,
  dispatch: (action: AppAction) => void,
  dispatchLive: (action: LiveAction) => void,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  if (bridge === undefined) {
    throw new Error('后台服务未连接，请连接后重试。');
  }
  if (rows.length === 0) {
    return;
  }
  const target = workspaceId || rows[0]?.workspaceId;
  if (!target) {
    throw new Error('未找到目标工作区，请选择工作区后重试。');
  }
  const mentions: string[] = [];
  for (const row of rows) {
    if (row.workspaceId === undefined || row.status === 'cleaned') {
      throw new Error(`${row.name} 已不可用，请刷新文件列表后重试。`);
    }
    const saved = await callPluginControl(bridge, 'library.attach', {
      id: row.id,
      workspaceId: row.workspaceId,
      targetWorkspaceId: target,
    });
    signal?.throwIfAborted();
    if (
      typeof saved !== 'object' ||
      saved === null ||
      !('path' in saved) ||
      typeof saved.path !== 'string' ||
      saved.path === ''
    ) {
      throw new Error(`${row.name} 未能添加，请重试。`);
    }
    mentions.push(
      serializeMention({
        kind: 'file',
        id: saved.path,
        label: row.name.split('/').at(-1) ?? row.name,
      }),
    );
  }
  const session = await startSession(bridge, target);
  signal?.throwIfAborted();
  dispatchLive({ type: 'put-session', session });
  dispatch({ type: 'begin', sessionId: session.sessionId, workspaceId: target });
  dispatch({ type: 'compose-prompt', text: `${mentions.join(' ')} ` });
}

export function libraryTaskHandler(
  bridge: HostBridge | undefined,
  workspaceId: string,
  dispatch: (action: AppAction) => void,
  dispatchLive: (action: LiveAction) => void,
): (rows: readonly LibraryRow[], signal: AbortSignal) => Promise<void> {
  return (rows, signal) =>
    composeLibraryTask(rows, bridge, workspaceId, dispatch, dispatchLive, signal);
}
