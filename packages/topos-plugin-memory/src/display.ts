import { extensionDisplayEvent } from '@topos/core/extension';
import type { AgentEvent } from '@topos/core';

import type { MemoryContextPayload } from './events.js';
import { MEMORY_NAMESPACE } from './types.js';

export const MEMORY_CONTEXT_DISPLAY_EVENT = 'context';

export const MEMORY_CONTEXT_DISPLAY_TYPE = extensionDisplayEvent({
  pluginId: MEMORY_NAMESPACE,
  name: MEMORY_CONTEXT_DISPLAY_EVENT,
  display: { title: '' },
}).unknownType;

function userVisibleContent(payload: MemoryContextPayload): {
  readonly title: string;
  readonly text: string;
  readonly tone: 'amber' | 'teal';
} {
  if (payload.budget.truncated) {
    return {
      title: '部分记忆未载入',
      text: '受上下文容量限制，本轮仅载入了部分记忆。',
      tone: 'amber',
    };
  }
  if (payload.fallback.length > 0) {
    return {
      title: '记忆检索已降级',
      text: '部分记忆暂时无法检索，本轮已使用可用信息继续。',
      tone: 'amber',
    };
  }
  return {
    title: `本轮参考了 ${String(payload.records.length)} 条记忆`,
    text: payload.records
      .map((record) => record.text.trim())
      .filter(Boolean)
      .join('\n\n'),
    tone: 'teal',
  };
}

/** 正常空快照只负责清除模型上下文；异常空结果仍需让用户知道发生了什么。 */
export function memoryContextShouldDisplay(payload: MemoryContextPayload): boolean {
  return payload.records.length > 0 || payload.budget.truncated || payload.fallback.length > 0;
}

/** 历史回放只拿呈现必需字段；查询、标识、修订、来源与预算数值仍只留在审计日志。 */
export function memoryContextReplayPayload(
  payload: MemoryContextPayload,
): Readonly<Record<string, unknown>> {
  return {
    records: payload.records.map((record) => ({ text: record.text })),
    truncated: payload.budget.truncated,
    degraded: payload.fallback.length > 0,
  };
}

/** 会话里只展示已采用的记忆正文；完整召回证据留在会话事件中供诊断读取。 */
export function memoryContextDisplayEvent(payload: MemoryContextPayload): AgentEvent {
  const content = userVisibleContent(payload);
  return extensionDisplayEvent({
    pluginId: MEMORY_NAMESPACE,
    name: MEMORY_CONTEXT_DISPLAY_EVENT,
    display: {
      title: content.title,
      icon: 'database',
      tone: content.tone,
      initiallyExpanded: false,
      blocks: content.text === '' ? [] : [{ kind: 'text', text: content.text, format: 'prose' }],
    },
    message: `本轮参考了 ${String(payload.records.length)} 条记忆。`,
  });
}
