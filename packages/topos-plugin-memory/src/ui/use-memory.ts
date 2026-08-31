import { useMemo } from 'react';

import type { UiControlProxy as HostBridge } from '@topos/ui-extension';
import {
  createMemory,
  readMemorySnapshot,
  readMemoryHistory,
  removeMemory,
  reviewMemoryProposal,
  setMemoryProposalFormation,
  updateMemory,
  type EditableMemoryRecord,
  type MemoryRecall,
  type MemoryHistoryView,
  type MemorySnapshot,
  type PersistentMemoryScope,
} from './memory-commands.js';

export interface MemoryPort {
  readonly load: () => Promise<MemorySnapshot>;
  readonly create: (draft: {
    readonly scope: PersistentMemoryScope;
    readonly recall: MemoryRecall;
    readonly text: string;
    readonly tags: readonly string[];
  }) => Promise<EditableMemoryRecord>;
  readonly update: (
    draft: Pick<EditableMemoryRecord, 'id' | 'revision' | 'scope' | 'recall' | 'text' | 'tags'>,
  ) => Promise<EditableMemoryRecord>;
  readonly remove: (
    record: Pick<EditableMemoryRecord, 'id' | 'revision' | 'scope'>,
  ) => Promise<void>;
  readonly history: (
    record: Pick<EditableMemoryRecord, 'id' | 'scope'>,
  ) => Promise<MemoryHistoryView>;
  readonly review: (id: string, decision: 'accept' | 'reject') => Promise<void>;
  readonly setProposalFormation: (enabled: boolean) => Promise<void>;
}

/** 记忆页只拿普通回调，不认识 bridge，也不靠宿主的“当前工作区”猜一次。 */
export function useMemory(
  bridge: HostBridge | undefined,
  workspaceId: string,
): MemoryPort | undefined {
  return useMemo(
    () =>
      bridge === undefined
        ? undefined
        : {
            load: () => readMemorySnapshot(bridge, workspaceId),
            create: (draft) => createMemory(bridge, workspaceId, draft),
            update: (draft) => updateMemory(bridge, workspaceId, draft),
            remove: (record) => removeMemory(bridge, workspaceId, record),
            history: (record) => readMemoryHistory(bridge, workspaceId, record),
            review: (id, decision) => reviewMemoryProposal(bridge, workspaceId, id, decision),
            setProposalFormation: (enabled) => setMemoryProposalFormation(bridge, enabled),
          },
    [bridge, workspaceId],
  );
}
