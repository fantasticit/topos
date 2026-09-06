import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

/**
 * 产物快捷键要打开的是当前对话**最近**产出的那一件。
 *
 * 按 `find` 取到的是数组里的头一条，与「最近」没有关系——同一个会话产出好几件时，
 * 快捷键会稳定地打开其中最旧的那一件。
 */
export function latestArtifactOf(
  library: readonly LibraryRow[],
  sessionId: string | null | undefined,
): LibraryRow | undefined {
  if (sessionId === null || sessionId === undefined) {
    return undefined;
  }
  return library
    .filter((item) => item.sessionId === sessionId)
    .reduce<LibraryRow | undefined>(
      (best, item) => (best === undefined || item.createdAt > best.createdAt ? item : best),
      undefined,
    );
}
