import { describe, expect, it } from 'vitest';

import {
  MEMORY_OPERATION_LABELS,
  memoryOperationLabelOf,
} from '@/features/memory/model/memory-center-view.js';
import { type MemoryRevisionView } from '@/features/memory/model/memory-types.js';

const OPERATIONS = [
  'add',
  'update',
  'remove',
] as const satisfies readonly MemoryRevisionView['operation'][];

describe('记忆操作标签', () => {
  it('覆盖全部结构化操作，且三种操作不会退化成同一个展示类别', () => {
    expect(Object.keys(MEMORY_OPERATION_LABELS).sort()).toEqual([...OPERATIONS].sort());
    expect(new Set(OPERATIONS.map(memoryOperationLabelOf))).toHaveLength(3);
  });
});
