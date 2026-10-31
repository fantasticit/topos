import { type EditableMemoryRecord, type MemoryRevisionView } from './memory-types.js';

export const MEMORY_OPERATION_LABELS = Object.freeze({
  add: '新增记忆',
  update: '更新记忆',
  remove: '删除记忆',
}) satisfies Readonly<Record<MemoryRevisionView['operation'], string>>;

export function memoryOperationLabelOf(operation: MemoryRevisionView['operation']): string {
  return MEMORY_OPERATION_LABELS[operation];
}

export function memoryTagsOf(raw: string): readonly string[] {
  return [
    ...new Set(
      raw
        .split(/[,，、]/u)
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ];
}

export function memorySourceLabelOf(source: EditableMemoryRecord['source']): string {
  if (source === 'model') {
    return '对话中保存';
  }
  return source === 'user' ? '手动维护' : '审核后保存';
}

/** 建一次反复用：每条记忆都要调它，现建一个格式器要二十来微秒。 */
const MEMORY_MOMENT = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

export function memoryMomentOf(at: number): string {
  return MEMORY_MOMENT.format(at);
}
