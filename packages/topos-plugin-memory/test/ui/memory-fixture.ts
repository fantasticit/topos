import { vi } from 'vitest';
import type { EditableMemoryRecord, MemorySnapshot } from '@/ui/memory-commands.js';
import type { MemoryPort } from '@/ui/use-memory.js';
export const record: EditableMemoryRecord = {
  id: 'u',
  revision: 1,
  scope: 'user',
  recall: 'relevant',
  text: '记忆原文',
  tags: ['工作'],
  source: 'model',
  createdAt: 1,
  updatedAt: 2,
};
export const workspaceRecord: EditableMemoryRecord = {
  ...record,
  id: 'w',
  scope: 'workspace',
  recall: 'always',
  tags: [],
};
export const snapshot: MemorySnapshot = {
  user: [record],
  workspace: [workspaceRecord],
  recordProblems: [],
  proposals: [],
  proposalProblems: [],
  proposalFormationEnabled: false,
};
export function memoryPort(patch: Partial<MemoryPort> = {}) {
  return {
    load: vi.fn(async () => snapshot),
    create: vi.fn(async (draft) => ({ ...record, ...draft, id: 'created' })),
    update: vi.fn(async (draft) => ({ ...record, ...draft, revision: draft.revision + 1 })),
    remove: vi.fn(async () => undefined),
    history: vi.fn(async () => ({
      revisions: [{ operation: 'add' as const, record, at: 1 }],
      problems: [],
    })),
    review: vi.fn(async () => undefined),
    setProposalFormation: vi.fn(async () => undefined),
    ...patch,
  } satisfies MemoryPort;
}
