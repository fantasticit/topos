/**
 * 审计事件：每次抓取、每次搜索、每次发往搜索端点的请求，各落一条会话事件。
 *
 * 三条都是插件命名空间的扩展事件（`plugin.<pluginKey>.<名字>`，由 `pluginEventType` 生成），
 * **模型与界面都不读**（`modelProjection` / `uiPresentation` 封存为 `none`）：它们是给读日志的人
 * 看的账——查询词、URL、状态码、字节数——不含响应正文。正文已经作为工具结果进了日志，
 * 再抄一份只会让日志翻倍。
 */
import type { SessionEvent } from '@topos/core';
import type { ReplayEntryContent } from '@topos/core/observability';
import { pluginEventType } from '@topos/plugin-node-api';

import { WEB_PLUGIN_ID } from './types.js';

export const WEB_FETCH_EVENT = pluginEventType(WEB_PLUGIN_ID, 'fetch');
export const WEB_SEARCH_EVENT = pluginEventType(WEB_PLUGIN_ID, 'search');
export const WEB_SEARCH_REQUEST_EVENT = pluginEventType(WEB_PLUGIN_ID, 'search-request');

const NONE = { version: 1, kind: 'none' } as const;

export interface FetchAudit {
  readonly url: string;
  readonly finalUrl?: string | undefined;
  readonly status?: number | undefined;
  readonly bytes?: number | undefined;
  readonly truncated?: boolean | undefined;
  /** 失败时的 `WEB_*` 码。 */
  readonly code?: string | undefined;
}

export interface SearchAudit {
  readonly queries: readonly string[];
  readonly results: number;
  readonly provider: string;
  readonly code?: string | undefined;
}

export interface SearchRequestAudit {
  readonly endpoint: string;
  readonly query: string;
  readonly results: number;
  readonly durationMs: number;
  readonly status?: number | undefined;
}

function auditEvent(extType: string, payload: object): SessionEvent {
  return {
    type: 'extension',
    extType,
    payload: { ...payload },
    modelProjection: NONE,
    uiPresentation: NONE,
  };
}

export const fetchAuditEvent = (audit: FetchAudit): SessionEvent =>
  auditEvent(WEB_FETCH_EVENT, audit);
export const searchAuditEvent = (audit: SearchAudit): SessionEvent =>
  auditEvent(WEB_SEARCH_EVENT, audit);
export const searchRequestAuditEvent = (audit: SearchRequestAudit): SessionEvent =>
  auditEvent(WEB_SEARCH_REQUEST_EVENT, audit);

/** 往会话日志追加一条审计事件的口子。由运行时闭进 `run.session.log`。 */
export type AuditSink = (event: SessionEvent) => Promise<void>;

function payloadOf(
  event: SessionEvent,
  extType: string,
): Readonly<Record<string, unknown>> | undefined {
  return event.type === 'extension' && event.extType === extType ? event.payload : undefined;
}

function presented(event: SessionEvent, title: string, summary: string): ReplayEntryContent {
  return {
    kind: 'presented',
    eventType: 'extension',
    ...(event.type === 'extension' ? { extType: event.extType } : {}),
    owner: WEB_PLUGIN_ID,
    display: { tag: '网页访问', title, summary },
  };
}

/** 诊断页上的一行：抓了哪个地址、结果如何。 */
export function fetchReplayEntry(event: SessionEvent): ReplayEntryContent | undefined {
  const payload = payloadOf(event, WEB_FETCH_EVENT);
  if (payload === undefined || typeof payload.url !== 'string') {
    return undefined;
  }
  const outcome =
    typeof payload.code === 'string' ? payload.code : `HTTP ${String(payload.status ?? '')}`;
  return presented(event, '抓取网页', `${payload.url} · ${outcome}`);
}

/** 诊断页上的一行：搜了哪些词、得到几条。 */
export function searchReplayEntry(event: SessionEvent): ReplayEntryContent | undefined {
  const payload = payloadOf(event, WEB_SEARCH_EVENT) ?? payloadOf(event, WEB_SEARCH_REQUEST_EVENT);
  if (payload === undefined) {
    return undefined;
  }
  const queries = Array.isArray(payload.queries)
    ? payload.queries.join('、')
    : String(payload.query ?? '');
  return presented(event, '搜索网页', `${queries} · ${String(payload.results ?? 0)} 条`);
}
