import type { FileEntry } from '@/features/file-sources/model/index.js';

/**
 * 产物快捷键要打开的是当前对话**最近**产出的那一件。
 *
 * 按 `find` 取到的是数组里的头一条，与「最近」没有关系——同一个会话产出好几件时，
 * 快捷键会稳定地打开其中最旧的那一件。
 */
export function latestSessionFileOf(
  files: readonly FileEntry[],
  sessionId: string | null | undefined,
): FileEntry | undefined {
  if (sessionId === null || sessionId === undefined) {
    return undefined;
  }
  return files
    .filter((item) => item.sessionId === sessionId)
    .reduce<FileEntry | undefined>(
      (best, item) => (best === undefined || item.updatedAt > best.updatedAt ? item : best),
      undefined,
    );
}
