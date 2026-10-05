export const PREVIEW_ARTIFACT_CONTROLS = [
  'library.search',
  'library.search-all',
  'library.reveal',
  'library.delete',
  'library.explain',
  'library.retrieve',
  'library.thumbnail',
  'library.attach',
] as const;

export const PREVIEW_PLUGIN_CATALOG = [
  {
    id: 'fixture.desktop-pet',
    version: '0.0.1',
    digest: 'sha256:desktop-pet',
    source: 'bundled',
    state: 'active',
    capability: { title: '桌面宠物', description: '桌面宠物目录', icon: null },
    controls: ['desktop-pet.pets.list'],
    surfaces: [],
  },
  {
    id: 'fixture.artifact',
    version: '0.0.1',
    digest: 'sha256:artifact',
    source: 'bundled',
    state: 'active',
    capability: { title: '产物', description: '产物目录与预览', icon: null },
    controls: PREVIEW_ARTIFACT_CONTROLS,
    surfaces: [],
  },
  {
    id: 'fixture.context',
    version: '0.0.1',
    digest: 'sha256:context',
    source: 'bundled',
    state: 'active',
    capability: { title: '上下文', description: '上下文用量', icon: null },
    controls: ['context.usage'],
    surfaces: [],
  },
] as const;

export function createPreviewPluginFixture(input: {
  readonly pets: unknown;
  readonly search: unknown;
  readonly searchAll: unknown;
  readonly retrieve: unknown;
  readonly thumbnail: unknown;
  readonly contextUsage: unknown;
}) {
  const artifactAnswers: Readonly<Record<string, unknown>> = {
    'library.search': input.search,
    'library.search-all': input.searchAll,
    'library.retrieve': input.retrieve,
    'library.thumbnail': input.thumbnail,
    'library.attach': { path: '.topos/artifacts/preview.md' },
  };
  return {
    catalog: PREVIEW_PLUGIN_CATALOG,
    call(params: unknown): unknown {
      const call = params as { pluginId?: unknown; method?: unknown; params?: unknown } | undefined;
      if (call?.pluginId === 'fixture.desktop-pet' && call.method === 'desktop-pet.pets.list') {
        return input.pets;
      }
      if (call?.pluginId === 'fixture.context' && call.method === 'context.usage') {
        return input.contextUsage;
      }
      if (
        call?.pluginId === 'fixture.artifact' &&
        typeof call.method === 'string' &&
        PREVIEW_ARTIFACT_CONTROLS.includes(
          call.method as (typeof PREVIEW_ARTIFACT_CONTROLS)[number],
        )
      ) {
        return artifactAnswers[call.method];
      }
      throw new Error('拒绝未声明的预览插件控制调用');
    },
  };
}
