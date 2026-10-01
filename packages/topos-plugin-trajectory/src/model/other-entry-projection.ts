import type { ReplayEntry } from '@topos/core/observability';

type OtherEntry = Extract<ReplayEntry, { kind: 'other' }>;

export interface OtherEntryProjection {
  readonly title: string;
  readonly summary: string;
  readonly text: string;
  readonly status: 'completed' | 'incomplete';
  readonly projectionState:
    | 'projected-extension'
    | 'stale-known-event'
    | 'private-extension'
    | 'unknown-event';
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
  'compaction.started': { fact: '上下文整理开始记录', sourceMeaning: 'compaction-start' },
  'compaction.finished': { fact: '上下文整理结果', sourceMeaning: 'compaction-result' },
  'member.wakeup': { fact: '协作通知', sourceMeaning: 'collaboration-notice' },
};

const STALE_EXTENSION_EVENTS: Readonly<Record<string, KnownEvent>> = {
  'topos.memory.context': { fact: '记忆上下文', sourceMeaning: 'memory-context' },
  'topos.language.reminder': { fact: '运行提醒', sourceMeaning: 'language-reminder' },
  'topos.external-agent.message': {
    fact: '外部智能体消息',
    sourceMeaning: 'external-agent-message',
  },
  'topos.external-agent.result': {
    fact: '外部智能体结果',
    sourceMeaning: 'external-agent-result',
  },
};

function payloadTextOf(payload: Readonly<Record<string, unknown>> | undefined) {
  if (payload === undefined) {
    return undefined;
  }
  if (typeof payload['text'] === 'string') {
    return payload['text'].trim();
  }
  if (!Array.isArray(payload['records'])) {
    return undefined;
  }
  const texts = payload['records'].flatMap((record) => {
    const text = (record as { readonly text?: unknown }).text;
    return typeof text === 'string' && text.trim() !== '' ? [text.trim()] : [];
  });
  return texts.length === 0 ? undefined : texts.join('\n\n');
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

function privateExtension(): OtherEntryProjection {
  return {
    title: '扩展记录受保护',
    summary: '该扩展未提供可安全展示的内容',
    text: '这条扩展记录没有登记可安全展示的内容。为避免泄露内部数据，轨迹只保留来源信息。',
    status: 'incomplete',
    projectionState: 'private-extension',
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
  if (entry.extType === 'topos.memory.context' && entry.extensionPayload !== undefined) {
    return projectedExtension(entry, text ?? '本轮没有可用记忆');
  }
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
  return entry.eventType === 'extension' ? privateExtension() : unknownEvent();
}
