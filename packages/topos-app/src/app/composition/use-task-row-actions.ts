import { useMemo } from 'react';

import type { UiSession } from '@/features/conversation/model/session.js';
import type { TaskRowControls } from '@/features/conversation/ui/task-row-controls.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { confirmOverlay } from '@/shared/ui/AppOverlay.js';
import { reloadSessions } from './host-commands.js';
import type { LiveAction } from './live-state.js';

/**
 * 侧栏任务行的整理动作（U19），全部走后台服务既有的方法：
 *
 * - 改名：`session.metadata` 取版本号，再 `session.rename`（与任务页「重命名」同一条）；
 * - 置顶：`task.organize.get` 取版本号，再 `task.organize.patch { pinned }`（宿主持久化）；
 * - 删除：确认后先 `session.archive`（运行中的先停下），再 `session.delete-archived`。
 *   宿主的永久删除只认已归档的任务，这条守卫原样保留，没有另开一条能直接删活任务的路。
 *
 * 没连上后台服务时整份不给：菜单里就没有这些项。
 */
export function useTaskRowActions(
  bridge: HostBridge | undefined,
  workspaceId: string,
  dispatchLive: (action: LiveAction) => void,
): TaskRowControls | undefined {
  return useMemo(() => {
    if (bridge === undefined) {
      return undefined;
    }
    const refOf = (session: UiSession) => ({
      workspaceId: session.workspaceId,
      sessionId: session.sessionId,
    });
    const reload = () => reloadSessions(bridge, workspaceId, dispatchLive);
    return {
      rename: async (session: UiSession, title: string) => {
        const metadata = (await bridge.call('session.metadata', refOf(session))) as {
          revision: number;
        };
        await bridge.call('session.rename', {
          ...refOf(session),
          title,
          expectedRevision: metadata.revision,
        });
        await reload();
      },
      setPinned: async (session: UiSession, pinned: boolean) => {
        try {
          const current = (await bridge.call('task.organize.get', refOf(session))) as {
            revision: number;
          };
          await bridge.call('task.organize.patch', {
            ...refOf(session),
            expectedRevision: current.revision,
            patch: { pinned },
          });
        } catch (error) {
          dispatchLive({ type: 'error', message: messageOf(error) });
        }
      },
      remove: (session: UiSession) => {
        confirmOverlay({
          title: '永久删除该任务？',
          content: '任务及其对话记录将被永久删除，无法恢复。工作区中的文件不会删除。',
          okText: '永久删除',
          okButtonProps: { danger: true },
          // 焦点落在「取消」：随手一个回车不该是永久删除。
          focusable: { autoFocusButton: 'cancel' as const },
          onOk: async () => {
            try {
              await bridge.call('session.archive', { sessionId: session.sessionId });
              await bridge.call('session.delete-archived', refOf(session));
            } catch (error) {
              dispatchLive({ type: 'error', message: messageOf(error) });
            }
            await reload();
          },
        });
      },
    } satisfies TaskRowControls;
  }, [bridge, workspaceId, dispatchLive]);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
