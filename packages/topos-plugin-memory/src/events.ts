import type { ExtensionDisplay, ExtensionEvent, Projection } from '@topos/core/extension';
import type { ReplayEntryContent } from '@topos/core/observability';
import { pluginEventType } from '@topos/plugin-node-api';

import {
  MEMORY_NAMESPACE,
  MEMORY_PLUGIN_ID,
  type MemoryScope,
  type MemorySource,
} from './types.js';

/**
 * 当前记忆功能唯一的模型可见事件：插件命名空间类型 `plugin.<pluginKey>.context`，
 * 由平台唯一出口生成（design §23.3，新事件一律走插件命名空间）。
 */
export const MEMORY_CONTEXT_EVENT = pluginEventType(MEMORY_PLUGIN_ID, 'context');
/** 投影槽与插件配置命名空间同名，避免另造一份身份。 */
export const MEMORY_CONTEXT_SLOT = MEMORY_NAMESPACE;

export const MEMORY_RECALL_REASONS = [
  'always',
  'lexical',
  'semantic',
  'rerank',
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

/** 投影只搬运已记录正文；空正文通过空内容清除本插件的命名槽。 */
export function projectMemoryContext(event: Pick<MemoryContextEvent, 'payload'>): Projection {
  return slotProjectionOf(event.payload);
}

function slotProjectionOf(payload: MemoryContextPayload) {
  return {
    kind: 'slot' as const,
    slot: MEMORY_CONTEXT_SLOT,
    role: 'user' as const,
    audience: { runId: payload.runId },
    content: payload.text.length === 0 ? [] : [{ kind: 'text' as const, text: payload.text }],
  };
}

/**
 * 构造一条可审计的上下文快照事件，并**在写入时内联封存**模型投影与展示描述：owner 停用
 * 或不在场时，模型历史与诊断回放都只读日志字节就能还原，不依赖在线投影器。两份封存都只由
 * 载荷算出，与在线投影器、owner 回放条目逐字节同源。
 */
export function memoryContextEvent(payload: MemoryContextPayload, at?: number): MemoryContextEvent {
  return {
    type: 'extension',
    extType: MEMORY_CONTEXT_EVENT,
    payload,
    modelProjection: { version: 1, kind: 'operation', operation: slotProjectionOf(payload) },
    uiPresentation: { version: 1, kind: 'descriptor', descriptor: replayDisplayOf(payload) },
    ...(at === undefined ? {} : { at }),
  };
}

/** 诊断页标签与轨迹页标题共用的那一个说法（design §23.9 用户裁决）。 */
export const MEMORY_REPLAY_TAG = '参考记忆';

function replayTitleOf(payload: MemoryContextPayload): string {
  const count = `本轮参考了 ${payload.records.length.toLocaleString('en-US')} 条记忆`;
  return payload.fallback.length > 0 ? `记忆检索已降级，${count}` : count;
}

/**
 * 回放条目用通用 `presented` 说话（G2 / U5）：标签、说明行与展开正文都出自 owner，
 * 诊断页与轨迹页不再认这个事件类型。正文只取已采用记忆的文字；查询、标识、修订、
 * 来源与预算这些召回证据仍只留在审计日志。
 *
 * `owner` 由平台按投影的注册者覆盖填写（插件自报不算），这里只占位。
 */
export function memoryContextReplayEntry(event: MemoryContextEvent): ReplayEntryContent {
  return {
    kind: 'presented',
    eventType: 'extension',
    extType: MEMORY_CONTEXT_EVENT,
    owner: MEMORY_NAMESPACE,
    display: replayDisplayOf(event.payload),
  };
}

function replayDisplayOf(payload: MemoryContextPayload): ExtensionDisplay {
  const blocks = payload.records.flatMap((record) => {
    const text = record.text.trim();
    return text === '' ? [] : [{ kind: 'text' as const, text, format: 'prose' as const }];
  });
  return { tag: MEMORY_REPLAY_TAG, title: replayTitleOf(payload), blocks };
}
