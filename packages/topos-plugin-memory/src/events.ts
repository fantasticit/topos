import type { MemoryInjectedEvent, MemoryScope } from '@topos/core';
import type { ExtensionEvent, Projection } from '@topos/core/extension';
import type { ReplayEntryContent } from '@topos/core/observability';

import { memoryContextReplayPayload } from './display.js';
import { MEMORY_NAMESPACE, type MemorySource } from './types.js';

/** 已冻结在 v1 日志中的旧记忆事件；仅保留观察回放归属。 */
export const LEGACY_MEMORY_INJECTED_EVENT = 'memory.injected';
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
  /** 已通过候选准入、但因预算未进入快照的完整记录数。 */
  readonly omittedRecords?: number;
}

export interface MemoryContextRetrieval {
  readonly scannedRecords: number;
  readonly alwaysRecords: number;
  readonly lexicalHits: number;
  readonly lexicalAccepted: number;
  readonly semanticHits: number;
  readonly semanticAccepted: number;
  readonly exactHits: number;
  readonly filteredLowConfidence: number;
  readonly limitedRankEntries: number;
  readonly candidateCount: number;
}

export interface MemoryContextPayload extends Readonly<Record<string, unknown>> {
  /** 进入模型请求的精确正文；空串表示清除快照。 */
  readonly text: string;
  readonly query: string;
  readonly runId: string;
  readonly turnId: string;
  readonly records: readonly MemoryContextRecordRef[];
  readonly budget: MemoryContextBudget;
  /** 新日志总是写入；可选用于重放没有该证据的历史事件。 */
  readonly retrieval?: MemoryContextRetrieval;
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

/** 观察面只搬运旧日志里已持久化的公开字段。 */
export function legacyMemoryInjectedReplayEntry(event: MemoryInjectedEvent): ReplayEntryContent {
  return {
    kind: 'memory',
    scope: event.scope,
    text: event.text,
    ...(event.source === undefined ? {} : { source: event.source }),
  };
}

/** 当前快照的回放仅暴露呈现所需字段；完整召回证据仍只留在审计日志。 */
export function memoryContextReplayEntry(event: MemoryContextEvent): ReplayEntryContent {
  return {
    kind: 'other',
    eventType: 'extension',
    extType: MEMORY_CONTEXT_EVENT,
    extensionPayload: memoryContextReplayPayload(event.payload),
  };
}
