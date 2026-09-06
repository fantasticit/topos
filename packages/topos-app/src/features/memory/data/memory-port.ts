import { type MemoryPort } from '@/features/memory/model/memory-port.js';

import {
  createMemory,
  readMemoryHistory,
  readMemorySnapshot,
  removeMemory,
  reviewMemoryProposal,
  setMemoryProposalFormation,
  updateMemory,
} from '@/features/memory/data/memory-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/** 记忆页只拿普通回调，不认识 bridge，也不靠宿主的“当前工作区”猜一次。 */
export function createMemoryPort(
  bridge: HostBridge | undefined,
  workspaceId: string,
): MemoryPort | undefined {
  return bridge === undefined
    ? undefined
    : {
        load: () => readMemorySnapshot(bridge, workspaceId),
        create: (draft) => createMemory(bridge, workspaceId, draft),
        update: (draft) => updateMemory(bridge, workspaceId, draft),
        remove: (record) => removeMemory(bridge, workspaceId, record),
        history: (record) => readMemoryHistory(bridge, workspaceId, record),
        review: (id, decision) => reviewMemoryProposal(bridge, workspaceId, id, decision),
        setProposalFormation: (enabled) => setMemoryProposalFormation(bridge, enabled),
      };
}
