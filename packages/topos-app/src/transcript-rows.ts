/**
 * 转录行的两个共享小工具。**从 `transcript-model.ts` 分出来**：那份文件到了有效行
 * 上限，而这两个函数与"哪一类事件投影成什么行"无关——它们只是按标识合并与取数组。
 */
import type { GuiRow } from './transcript-model.js';

export function upsertNamed(rows: readonly GuiRow[], next: GuiRow | undefined): GuiRow[] {
  if (next === undefined) {
    return [...rows];
  }
  const copy = [...rows];
  const index = copy.findIndex((row) => row.id === next.id);
  if (index === -1) {
    copy.push(next);
  } else {
    copy[index] = { ...copy[index], ...next };
  }
  return copy;
}

export function asObjects(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (item): item is Record<string, unknown> => typeof item === 'object' && item !== null,
  );
}
