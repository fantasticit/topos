import type { MemoryRecord, MemorySource } from './types.js';

/**
 * 记忆记录给模型看的那一行，检索结果与自动召回快照共用。
 *
 * **来源必须写在行里**：`memory_update` / `memory_remove` 对自己写入的记录直接改，
 * 对用户维护的记录只提交候选并要求 `reason`——两条路的入参不同，而模型分辨目标
 * 走哪条路的唯一依据就是这一行。标识与修订号同理，`expectedRevision` 从这里来。
 */
const SOURCE_LABELS: Readonly<Record<MemorySource, string>> = Object.freeze({
  model: '自己写入',
  user: '用户维护',
  organizer: '自动整理',
});

export function memorySourceLabelOf(source: MemorySource): string {
  return SOURCE_LABELS[source];
}

export function memoryLineOf(record: MemoryRecord): string {
  const tags = record.tags.length === 0 ? '' : ` #${record.tags.join(' #')}`;
  return `- [${record.id}@${record.revision}] (${record.scope}/${record.recall}, ${memorySourceLabelOf(record.source)}) ${record.text}${tags}`;
}
