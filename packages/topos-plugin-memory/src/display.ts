import { extensionDisplayEvent } from '@topos/core/extension';
import type { AgentEvent, MemoryScope } from '@topos/core';

import type { MemoryContextPayload } from './events.js';
import { MEMORY_NAMESPACE } from './types.js';

export const MEMORY_CONTEXT_DISPLAY_EVENT = 'context';

export const MEMORY_CONTEXT_DISPLAY_TYPE = extensionDisplayEvent({
  pluginId: MEMORY_NAMESPACE,
  name: MEMORY_CONTEXT_DISPLAY_EVENT,
  display: { title: '' },
}).unknownType;

const SCOPE_TAG: Readonly<Record<MemoryScope, string>> = {
  user: '用户级',
  workspace: '工作区级',
  session: '会话级',
  run: '运行级',
};

const CONTEXT_SOURCE_LABEL = {
  model: '模型写入',
  user: '用户维护',
  organizer: '候选审核通过',
} as const;

/** 展示本轮选择证据、降级与预算裁切，正文取事件里已记录的精确文本。 */
export function memoryContextDisplayEvent(payload: MemoryContextPayload): AgentEvent {
  const degraded = payload.fallback.length > 0;
  let state = '完整';
  if (payload.budget.truncated) {
    state = '已按预算截断';
  } else if (degraded) {
    state = '已降级';
  }
  return extensionDisplayEvent({
    pluginId: MEMORY_NAMESPACE,
    name: MEMORY_CONTEXT_DISPLAY_EVENT,
    display: {
      title: `本轮召回 ${String(payload.records.length)} 条记忆`,
      icon: 'database',
      tone: degraded ? 'amber' : 'teal',
      tag: '记忆',
      summary: `使用 ${String(payload.budget.usedTokens)}/${String(payload.budget.limitTokens)} 个估算 token。`,
      state,
      blocks: [
        { kind: 'text', text: payload.text, format: 'plain' },
        {
          kind: 'items',
          items: payload.records.map((record) => ({
            label: `${record.id}@${String(record.revision)}`,
            tag: SCOPE_TAG[record.scope],
            state: `${CONTEXT_SOURCE_LABEL[record.source]} · ${record.reasons.join('、')}`,
          })),
        },
        ...(payload.fallback.length === 0
          ? []
          : [{ kind: 'chips' as const, chips: payload.fallback }]),
      ],
    },
    message: `本轮召回了 ${String(payload.records.length)} 条记忆。`,
  });
}
