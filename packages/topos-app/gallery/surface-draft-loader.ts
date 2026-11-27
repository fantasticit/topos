/** 编译时发现 owner 的预览模块；不通过外部 HTML 或未经构建的脚本启动。 */
export interface DraftScene {
  readonly view: string;
  readonly title: string;
  readonly placement: 'settings' | 'tab' | 'addon';
  readonly icon: string;
}
export interface DraftModule {
  readonly previewScenes: readonly DraftScene[];
  readonly previewEntryUrl: string;
  mountPluginSurface(element: HTMLElement, client?: unknown, previewView?: string): () => void;
}
export interface DraftEntry {
  readonly key: string;
  readonly module: DraftModule;
}
const modules = import.meta.glob<DraftModule>('../../*/gallery/preview.tsx');
export async function loadDraftEntries(): Promise<readonly DraftEntry[]> {
  const entries = await Promise.all(
    Object.entries(modules).map(async ([path, load]) => ({
      key: path.split('/').at(-3)!,
      module: await load(),
    })),
  );
  return entries.filter(
    ({ module }) =>
      Array.isArray(module.previewScenes) && typeof module.mountPluginSurface === 'function',
  );
}
export function selectDraft(entries: readonly DraftEntry[], query: URLSearchParams) {
  const entry = entries.find((one) => one.key === query.get('entry')) ?? entries[0];
  const scene =
    entry?.module.previewScenes.find((one) => one.view === query.get('view')) ??
    entry?.module.previewScenes[0];
  if (!entry || !scene) {
    throw new Error('没有可用的初稿。请从索引重新打开。');
  }
  return { entry, scene };
}
