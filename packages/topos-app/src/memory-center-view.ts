import type { EditableMemoryRecord } from './memory-commands.js';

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
    return '模型写入';
  }
  return source === 'user' ? '用户维护' : '候选审核通过';
}

export function memoryMomentOf(at: number): string {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(at);
}
