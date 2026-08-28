import type { MemoryScope } from '@topos/core';
import type { ExtensionEvent, Projection } from '@topos/core/extension';

import { MEMORY_NAMESPACE, type MemorySource } from './types.js';

/** 当前记忆功能唯一的模型可见事件。 */
export const MEMORY_CONTEXT_EVENT = `${MEMORY_NAMESPACE}.context`;
/** 投影槽与插件配置命名空间同名，避免另造一份身份。 */
export const MEMORY_CONTEXT_SLOT = MEMORY_NAMESPACE;

export const MEMORY_RECALL_REASONS = [
  'always',
  'lexical',
  'semantic',
  'phrase',
  'id',
  'tag',
] as const;
export type MemoryRecallReason = (typeof MEMORY_RECALL_REASONS)[number];

export interface MemoryContextRecordRef {
  readonly text: string;
  readonly id: string;
  readonly revision: number;
  readonly scope: MemoryScope;
  readonly recall: 'always' | 'relevant';
  readonly source: MemorySource;
  readonly reasons: readonly MemoryRecallReason[];
}

export interface MemoryContextBudget {
  readonly limitTokens: number;
  readonly usedTokens: number;
  readonly truncated: boolean;
}

export interface MemoryContextPayload extends Readonly<Record<string, unknown>> {
  /** 进入模型请求的精确正文；空串表示清除快照。 */
  readonly text: string;
  readonly query: string;
  readonly runId: string;
  readonly turnId: string;
  readonly records: readonly MemoryContextRecordRef[];
  readonly budget: MemoryContextBudget;
  readonly fallback: readonly string[];
}

export type MemoryContextEvent = Omit<ExtensionEvent, 'extType' | 'payload'> & {
  readonly extType: typeof MEMORY_CONTEXT_EVENT;
  readonly payload: MemoryContextPayload;
};

/** 构造一条可审计的上下文快照事件。 */
export function memoryContextEvent(payload: MemoryContextPayload, at?: number): MemoryContextEvent {
  return {
    type: 'extension',
    extType: MEMORY_CONTEXT_EVENT,
    payload,
    ...(at === undefined ? {} : { at }),
  };
}

/** 投影只搬运已记录正文；空正文通过空内容清除本插件的命名槽。 */
export function projectMemoryContext(event: MemoryContextEvent): Projection {
  return {
    kind: 'slot',
    slot: MEMORY_CONTEXT_SLOT,
    role: 'user',
    audience: { runId: event.payload.runId },
    content: event.payload.text.length === 0 ? [] : [{ kind: 'text', text: event.payload.text }],
  };
}
