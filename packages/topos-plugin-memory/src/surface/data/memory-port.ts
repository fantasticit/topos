import { type MemoryPort } from '../model/memory-port.js';

import {
  createMemory,
  readMemoryHistory,
  readMemorySnapshot,
  removeMemory,
  reviewMemoryProposal,
  setMemoryProposalFormation,
  updateMemory,
  type MemoryControl,
} from './memory-commands.js';

/** 记忆页只拿普通回调，不认识 control 通道，也不靠宿主的“当前工作区”猜一次。 */
export function createMemoryPort(control: MemoryControl, workspaceId: string): MemoryPort {
  return {
    load: () => readMemorySnapshot(control, workspaceId),
    create: (draft) => createMemory(control, workspaceId, draft),
    update: (draft) => updateMemory(control, workspaceId, draft),
    remove: (record) => removeMemory(control, workspaceId, record),
    history: (record) => readMemoryHistory(control, workspaceId, record),
    review: (id, decision) => reviewMemoryProposal(control, workspaceId, id, decision),
    setProposalFormation: (enabled) => setMemoryProposalFormation(control, enabled),
  };
}
