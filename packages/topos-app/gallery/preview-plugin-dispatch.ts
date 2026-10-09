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

/** 合成的通用文件来源（U15）：命令面板、`@` 候选、检视分区与转录补行都读它。 */
export const PREVIEW_FILE_OWNER = '@preview/files';
const PREVIEW_FILE_METHODS = {
  list: 'files.list',
  read: 'files.read',
  thumbnail: 'files.thumbnail',
} as const;

interface PreviewFileRow {
  readonly id: string;
  readonly name: string;
  readonly kind?: string;
  readonly status?: string;
  readonly bytes?: number;
  readonly createdAt?: number;
  readonly mediaType?: string;
  readonly sessionId?: string;
  readonly runId?: string | undefined;
  readonly workspaceId?: string | undefined;
}

const PREVIEW_TYPE_LABELS: Readonly<Record<string, string>> = {
  document: '文档',
  image: '图片',
  archive: '压缩包',
  data: '数据',
  code: '代码',
  report: '报告',
  other: '其他',
};

function previewFileList(rows: readonly PreviewFileRow[], params: unknown) {
  const query = (params ?? {}) as {
    sessionId?: string;
    workspaceId?: string;
    query?: string;
    limit?: number;
  };
  const kept = rows.filter(
    (row) =>
      (query.sessionId === undefined || row.sessionId === query.sessionId) &&
      (query.workspaceId === undefined || row.workspaceId === query.workspaceId) &&
      (query.query === undefined || row.name.toLowerCase().includes(query.query.toLowerCase())),
  );
  return {
    total: kept.length,
    items: kept.slice(0, query.limit ?? kept.length).map((row) => ({
      id: row.id,
      name: row.name,
      bytes: row.bytes,
      mediaType: row.mediaType,
      sessionId: row.sessionId,
      runId: row.runId,
      workspaceId: row.workspaceId,
      updatedAt: row.createdAt,
      typeLabel: row.kind === undefined ? undefined : PREVIEW_TYPE_LABELS[row.kind],
      ...(row.status === 'cleaned' ? { removed: true } : {}),
    })),
  };
}

export const PREVIEW_PLUGIN_CATALOG = [
  {
    id: PREVIEW_FILE_OWNER,
    version: '0.0.1',
    digest: 'sha256:preview-files',
    source: 'bundled',
    state: 'active',
    capability: { title: '文件', description: '合成文件来源', icon: null },
    controls: Object.values(PREVIEW_FILE_METHODS),
    surfaces: [],
    fileSources: [{ id: 'files', title: '我的文件', ...PREVIEW_FILE_METHODS }],
  },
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
] as const;

export function createPreviewPluginFixture(input: {
  readonly pets: unknown;
  readonly search: unknown;
  readonly searchAll: unknown;
  readonly retrieve: unknown;
  readonly thumbnail: unknown;
  readonly files: readonly PreviewFileRow[];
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
      if (call?.pluginId === PREVIEW_FILE_OWNER) {
        if (call.method === PREVIEW_FILE_METHODS.list) {
          return previewFileList(input.files, call.params);
        }
        if (call.method === PREVIEW_FILE_METHODS.read) {
          return input.retrieve;
        }
        if (call.method === PREVIEW_FILE_METHODS.thumbnail) {
          return input.thumbnail;
        }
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
