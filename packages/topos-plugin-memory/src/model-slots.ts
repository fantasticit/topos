import type { ModelBindingSlot } from '@topos/core';

/** 语义召回是词法基线之上的可选增强。 */
export const MEMORY_EMBEDDING_MODEL_SLOT: ModelBindingSlot = Object.freeze({
  key: 'topos.memory:embedding',
  label: '记忆语义检索模型',
  hint: '用于理解不同措辞表达的相同意图；未配置时继续使用本地词法检索。',
  optional: true,
  requirements: Object.freeze({
    anyOf: Object.freeze([
      Object.freeze({ purpose: 'embedding' as const, inputModalities: ['text'] as const }),
    ]),
  }),
});

/** 候选整理默认关闭，且只有绑定模型后才可能启用。 */
export const MEMORY_ORGANIZER_MODEL_SLOT: ModelBindingSlot = Object.freeze({
  key: 'topos.memory:organizer',
  label: '记忆整理模型',
  hint: '用于从成功轮次生成待审核候选；不会直接修改正式记忆。',
  optional: true,
  requirements: Object.freeze({
    anyOf: Object.freeze([
      Object.freeze({ purpose: 'chat' as const, outputModalities: ['text'] as const }),
    ]),
  }),
});
