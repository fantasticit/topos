import type { LibraryRow } from './contracts.js';
import type { RetrievedPayload } from './AppLibrary.js';
import type { ArtifactExplanation } from './library-explain.js';
export async function openLibraryRow(
  item: LibraryRow,
  handlers: {
    onRetrieve?: ((id: string) => Promise<RetrievedPayload | undefined>) | undefined;
    onExplain?: ((id: string) => Promise<ArtifactExplanation | undefined>) | undefined;
  },
  setPreview: (value: (RetrievedPayload & { id: string; name: string }) | null) => void,
  setExplained: (value: ArtifactExplanation | null) => void,
): Promise<void> {
  if (item.status !== 'cleaned') {
    const payload = await handlers.onRetrieve?.(item.id);
    if (payload !== undefined) {
      setPreview({ ...payload, id: item.id, name: item.name });
      return;
    }
  }
  const explained = await handlers.onExplain?.(item.id);
  // 宿主给不出解释时不弹一个空壳浮层：一个什么都不说的弹窗比不弹更糟。
  if (explained !== undefined) {
    setExplained(explained);
  }
}
