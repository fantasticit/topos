import type { ModelBindingSlot } from '@topos/core';

/** 语义召回是词法基线之上的可选增强。 */
export const MEMORY_EMBEDDING_MODEL_SLOT: ModelBindingSlot = Object.freeze({
  key: 'topos.memory:embedding',
  label: '记忆语义检索模型',
  hint: '根据语义查找相关记忆；未配置时使用关键词检索。',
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
  hint: '从已完成的对话中提取记忆建议，由您审核后应用。',
  optional: true,
  requirements: Object.freeze({
    anyOf: Object.freeze([
      Object.freeze({ purpose: 'chat' as const, outputModalities: ['text'] as const }),
    ]),
  }),
});

/** 专用重排是候选召回之后的可选增强。 */
export const MEMORY_RERANK_MODEL_SLOT: ModelBindingSlot = Object.freeze({
  key: 'topos.memory:rerank',
  label: '记忆重排模型',
  hint: '对检索到的记忆按相关性重新排序；未配置时保留原有排序。',
  optional: true,
  requirements: Object.freeze({
    anyOf: Object.freeze([
      Object.freeze({ purpose: 'rerank' as const, inputModalities: ['text'] as const }),
    ]),
  }),
});
