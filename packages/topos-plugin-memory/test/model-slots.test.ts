import { describe, expect, it } from 'vitest';

import { MEMORY_EMBEDDING_MODEL_SLOT, MEMORY_ORGANIZER_MODEL_SLOT } from '@/model-slots.js';

describe('记忆模型槽兼容要求', () => {
  it('语义检索只接受文本 Embedding 模型', () => {
    expect(MEMORY_EMBEDDING_MODEL_SLOT.requirements.anyOf).toEqual([
      { purpose: 'embedding', inputModalities: ['text'] },
    ]);
  });

  it('候选整理只接受能输出文本的对话模型', () => {
    expect(MEMORY_ORGANIZER_MODEL_SLOT.requirements.anyOf).toEqual([
      { purpose: 'chat', outputModalities: ['text'] },
    ]);
  });
});
