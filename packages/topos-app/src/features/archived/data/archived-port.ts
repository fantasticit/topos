import type { HostBridge } from '@topos/ui/rpc.js';

import { asArchivedPage, asPurgeOutcome } from '@/features/archived/data/archived-parse.js';
import type { ArchivedPort, ArchivedTaskRef } from '@/features/archived/model/index.js';

/**
 * 归档页那四条 RPC 的接线。
 *
 * **列与清在"全部工作区"那一档不带 `workspaceId`**：宿主那边缺席即全部工作区，
 * 而带一个空串过去会被当成一个名叫空串的工作区（找不到，于是列表永远是空的）。
 */
export function createArchivedPort(bridge: HostBridge): ArchivedPort {
  const scopeOf = (workspaceId?: string) =>
    workspaceId === undefined || workspaceId === '' ? {} : { workspaceId };
  return {
    list: async (workspaceId) =>
      asArchivedPage(await bridge.call('session.list-archived', scopeOf(workspaceId))),
    unarchive: async (ref: ArchivedTaskRef) => {
      await bridge.call('session.unarchive', { ...ref });
    },
    remove: async (ref: ArchivedTaskRef) => {
      await bridge.call('session.delete-archived', { ...ref });
    },
    purge: async (workspaceId) =>
      asPurgeOutcome(await bridge.call('session.purge-archived', scopeOf(workspaceId))),
  };
}
