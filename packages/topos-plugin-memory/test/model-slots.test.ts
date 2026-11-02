import { readFile } from 'node:fs/promises';
import { isModelCompatible } from '@topos/core';
import type { ModelBindingRequirements } from '@topos/core';
import { describe, expect, it } from 'vitest';

import {
  MEMORY_EMBEDDING_MODEL_SLOT,
  MEMORY_ORGANIZER_MODEL_SLOT,
  MEMORY_RERANK_MODEL_SLOT,
} from '@/model-slots.js';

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

it('清单的重排槽只接收文本重排模型，并与运行槽保持一致', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const slot = manifest.toposPlugin.capability.modelSlots.find(
    (entry: { key: string }) => entry.key === MEMORY_RERANK_MODEL_SLOT.key,
  ) as { requirements: ModelBindingRequirements; optional: boolean };
  expect(slot.requirements).toEqual(MEMORY_RERANK_MODEL_SLOT.requirements);
  expect(slot.optional).toBe(true);
  const modalities = {
    id: 'rank',
    channelId: 'local',
    displayName: '排序模型',
    remoteModelId: 'ranker',
    defaults: { purpose: 'rerank' },
    fillUsage: [],
    inputModalities: ['text'] as const,
    outputModalities: ['text'] as const,
  };
  expect(isModelCompatible({ ...modalities, purpose: 'rerank' }, slot.requirements)).toBe(true);
  for (const purpose of ['chat', 'embedding']) {
    expect(isModelCompatible({ ...modalities, purpose }, slot.requirements)).toBe(false);
  }
  expect(
    isModelCompatible(
      { ...modalities, purpose: 'rerank', inputModalities: ['image'] },
      slot.requirements,
    ),
  ).toBe(false);
});
