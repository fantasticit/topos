import { useMemo } from 'react';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { createSecurityPort } from '@/features/security/data/index.js';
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
      archived: bridge === undefined ? undefined : createArchivedPort(bridge),
    }),
    [bridge, workspaceId, workspaces],
  );
}
