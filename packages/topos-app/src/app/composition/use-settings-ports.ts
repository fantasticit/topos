import { useMemo } from 'react';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { createSecurityPort } from '@/features/security/data/index.js';
import { reloadSessions } from '@/app/composition/host-commands.js';
import type { LiveAction } from '@/app/composition/live-state.js';
import { createArchivedPort } from '@/features/archived/data/index.js';
import { createMemoryPort } from '@/features/memory/data/index.js';

/**
 * 设置弹窗那几格要的端口，外加它们共用的工作区名册。
 *
 * **名册也从这里出**：归档页要把工作区标识画成名字，而它与端口是同一件事的两半——
 * 调用点逐条列举的话，每加一格就多一行，而 `AppWorkspace.tsx` 贴着 500 行上限。
 */
export function useSettingsPorts(
  bridge: HostBridge | undefined,
  workspaceId: string,
  /*
   * 归档页改完东西之后要重拉任务列表——那一声由这里发出，不劳组合根自己拼。
   * **不给 `dispatch` 就不发**：没有它这一格照旧能用，只是侧栏要等下一次自然刷新，
   * 而那正是端到端抓到的洞。
   */
  dispatch?: (action: LiveAction) => void,
  // 缺省一份空名册：没有名册时归档页把标识原样显示，而不是让调用点各传一个 `[]`。
  workspaces: readonly ListedWorkspace[] = [],
) {
  return useMemo(
    () => ({
      workspaces,
      security: bridge === undefined ? undefined : createSecurityPort(bridge, workspaceId),
      memory: createMemoryPort(bridge, workspaceId),
      /*
       * **没连上宿主就不给这个端口**：设置里那一格随之整个不画（`availablePanes`），
       * 而不是画一个取不到数、只会转圈的列表。
       */
      archived:
        bridge === undefined
          ? undefined
          : createArchivedPort(bridge, () => {
              if (dispatch !== undefined) {
                void reloadSessions(bridge, workspaceId, dispatch);
              }
            }),
    }),
    [bridge, workspaceId, workspaces, dispatch],
  );
}
