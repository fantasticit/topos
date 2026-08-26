import { useMemo } from 'react';

import type { HostBridge } from './host-bridge.js';
import {
  readMemorySnapshot,
  updateMemory,
  type EditableMemoryRecord,
  type MemorySnapshot,
  type PersistentMemoryScope,
} from './memory-commands.js';

export interface MemoryPort {
  readonly load: () => Promise<MemorySnapshot>;
  readonly update: (draft: {
    readonly id: string;
    readonly scope: PersistentMemoryScope;
    readonly text: string;
    readonly tags: readonly string[];
  }) => Promise<EditableMemoryRecord>;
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
            update: (draft) => updateMemory(bridge, workspaceId, draft),
          },
    [bridge, workspaceId],
  );
}
