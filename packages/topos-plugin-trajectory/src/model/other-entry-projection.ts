import type { ReplayEntry } from '@topos/core/observability';

type OtherEntry = Extract<ReplayEntry, { kind: 'other' }>;

export interface OtherEntryProjection {
  readonly title: string;
  readonly summary: string;
  readonly text: string;
  readonly status: 'completed' | 'incomplete';
  readonly projectionState:
    'projected-extension' | 'stale-known-event' | 'unprojected-extension' | 'unknown-event';
  readonly sourceMeaning: string;
  readonly recovery?: 'restart-desktop' | 'update-or-restart-desktop' | 'none';
}

interface KnownEvent {
  readonly fact: string;
  readonly sourceMeaning: string;
}

const STALE_CORE_EVENTS: Readonly<Record<string, KnownEvent>> = {
  'session.started': { fact: '会话开始记录', sourceMeaning: 'session-start' },
  'session.forked': { fact: '会话派生记录', sourceMeaning: 'session-fork' },
  'run.tools': { fact: '工具清单', sourceMeaning: 'tool-inventory' },
  'approval.requested': { fact: '审批请求', sourceMeaning: 'approval-request' },
  'approval.resolved': { fact: '审批结果', sourceMeaning: 'approval-result' },
};

const STALE_EXTENSION_EVENTS: Readonly<Record<string, KnownEvent>> = {
  'topos.language.reminder': { fact: '运行提醒', sourceMeaning: 'language-reminder' },
};

function payloadTextOf(payload: Readonly<Record<string, unknown>> | undefined) {
  if (payload === undefined) {
    return undefined;
  }
  if (typeof payload['text'] === 'string' && payload['text'].trim() !== '') {
    return payload['text'].trim();
  }
  return Object.keys(payload).length === 0 ? undefined : JSON.stringify(payload, null, 2);
}

function projectedExtension(entry: OtherEntry, text: string): OtherEntryProjection {
  const known = STALE_EXTENSION_EVENTS[entry.extType ?? ''];
  return {
    title: known?.fact ?? '扩展消息',
    summary: text,
    text,
    status: 'completed',
    projectionState: 'projected-extension',
    sourceMeaning: known?.sourceMeaning ?? 'extension-event',
  };
}

function staleKnownEvent(known: KnownEvent): OtherEntryProjection {
  return {
    title: '记录无法解析',
    summary: `${known.fact}内容不可用 · 需要重新启动桌面应用`,
    text: `当前运行服务仍在使用旧版轨迹投影，因此无法读取${known.fact}的具体内容。重新启动桌面应用后，再次打开轨迹。`,
    status: 'incomplete',
    projectionState: 'stale-known-event',
    sourceMeaning: known.sourceMeaning,
    recovery: 'restart-desktop',
  };
}

function unprojectedExtension(): OtherEntryProjection {
  return {
    title: '扩展事件',
    summary: '已记录扩展事件',
    text: '此记录未提供公开展示内容，当前仅能确认事件已记录。这不表示记录损坏或内容被声明为私密。请确认提供此能力的扩展已启用并更新。',
    status: 'completed',
    projectionState: 'unprojected-extension',
    sourceMeaning: 'extension-event',
    recovery: 'none',
  };
}

function unknownEvent(): OtherEntryProjection {
  return {
    title: '记录无法解析',
    summary: '运行记录内容不可用 · 请更新或重新启动桌面应用',
    text: '当前桌面版本无法解释这条运行记录。请确认应用已更新并重新启动，然后再次打开轨迹。',
    status: 'incomplete',
    projectionState: 'unknown-event',
    sourceMeaning: 'unknown-event',
    recovery: 'update-or-restart-desktop',
  };
}

export function otherEntryProjectionOf(entry: OtherEntry): OtherEntryProjection {
  const text = payloadTextOf(entry.extensionPayload);
  if (text !== undefined) {
    return projectedExtension(entry, text);
  }
  const known =
    entry.eventType === 'extension'
      ? STALE_EXTENSION_EVENTS[entry.extType ?? '']
      : STALE_CORE_EVENTS[entry.eventType];
  if (known !== undefined) {
    return staleKnownEvent(known);
  }
  return entry.eventType === 'extension' ? unprojectedExtension() : unknownEvent();
}
