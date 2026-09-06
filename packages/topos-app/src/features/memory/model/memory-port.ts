import {
  type EditableMemoryRecord,
  type MemoryHistoryView,
  type MemoryRecall,
  type MemorySnapshot,
  type PersistentMemoryScope,
} from '@/features/memory/model/memory-types.js';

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
