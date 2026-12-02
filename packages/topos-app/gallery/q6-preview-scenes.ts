import { PLATFORM_VIEWS, platformPreview } from './q6-platform-preview.js';
import { previewKit, type PreviewDefinition, type PreviewKit } from './q6-preview-kit.js';
export interface PreviewScene {
  id: string;
  label: string;
  definition: PreviewDefinition;
  view?: string;
  entry?: string;
}
/** 静态 glob 使开发与构建都解析每个 owner 的模块，不依赖远端地址或专用开发配置。 */
const owners = import.meta.glob('../../*/gallery/q6-preview.mjs');
export async function loadPreviewScenes(): Promise<PreviewScene[]> {
  const platform = PLATFORM_VIEWS.map((view) => {
    const definition = platformPreview(view);
    return { id: view, view, label: definition.description, definition };
  });
  const contributed = await Promise.all(
    Object.entries(owners).map(async ([entry, load]) => {
      const module = (await load()) as { createPreview(kit: PreviewKit): PreviewDefinition };
      const definition = module.createPreview(previewKit);
      return { id: entry, entry, label: definition.description, definition };
    }),
  );
  return [...platform, ...contributed];
}
export function selectedPreview(scenes: PreviewScene[], query: URLSearchParams): PreviewScene {
  const entry = query.get('entry');
  const selected = entry
    ? scenes.find(
        (scene) =>
          scene.entry === entry ||
          (scene.entry !== undefined && entry.endsWith(scene.entry.replace(/^\.\.\/\.\./u, ''))),
      )
    : scenes.find((scene) => scene.view === (query.get('view') ?? 'catalog'));
  if (!selected) {
    throw new Error('初稿不存在，请从场景列表重新选择。');
  }
  return selected;
}
export function previewUrl(scene: PreviewScene, scheme: string, state: string) {
  const params = new URLSearchParams({ scheme, state });
  if (scene.entry) {
    params.set('entry', scene.entry);
  } else {
    params.set('view', scene.view ?? 'catalog');
  }
  return `/gallery/q6-preview.html?${params.toString()}`;
}
