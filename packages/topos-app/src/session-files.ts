import type { LibraryRow } from './live-state.js';

export function sessionFilesOf(
  library: readonly LibraryRow[],
  sessionId: string | null,
): readonly { id: string; name: string }[] {
  if (sessionId === null || sessionId === '') {
    return [];
  }
  return library
    .filter((item) => item.sessionId === sessionId)
    .map((item) => ({ id: item.id, name: item.name }));
}
