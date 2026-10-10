/** 合成的通用文件来源（U15）：命令面板、`@` 候选、检视分区与转录补行都读它。 */
export const PREVIEW_FILE_OWNER = '@preview/files';
const PREVIEW_FILE_METHODS = {
  list: 'files.list',
  read: 'files.read',
  thumbnail: 'files.thumbnail',
} as const;

export interface PreviewFileRow {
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

/** 合成的 `@` 候选来源（design §23.22）。 */
export const PREVIEW_MENTION_OWNER = '@preview/mentions';
const PREVIEW_MENTION_METHOD = 'people.list';

export const PREVIEW_PLUGIN_CATALOG = [
  {
    id: PREVIEW_FILE_OWNER,
    version: '0.0.1',
    digest: 'sha256:preview-files',
    source: 'bundled',
    state: 'active',
    capability: { title: '文件', description: '合成文件来源', icon: null },
    controls: Object.values(PREVIEW_FILE_METHODS),
    /*
     * 进侧栏一级的那一页（design §23.19 裁决 1）：整壳预览没有宿主替它开界面会话，
     * 点进去演的是 route 槽的「未能打开」态——页面主体本身在 owner 包的预览夹具里看。
     */
    surfaces: [
      {
        id: 'files-page',
        title: '我的文件',
        icon: 'books',
        slot: 'route',
        layout: 'page',
        lifecycle: 'runtime',
        navPlacement: 'primary',
        order: 100,
      },
    ],
    fileSources: [
      { id: 'files', title: '我的文件', ...PREVIEW_FILE_METHODS, surface: 'files-page' },
    ],
  },
  /*
   * 合成的通用 `@` 候选来源（design §23.22）：只在会话召唤了什么时答候选，与真实插件同一种调用。
   */
  {
    id: PREVIEW_MENTION_OWNER,
    version: '0.0.1',
    digest: 'sha256:preview-mentions',
    source: 'bundled',
    state: 'active',
    capability: { title: '候选', description: '合成 @ 候选来源', icon: null },
    controls: [PREVIEW_MENTION_METHOD],
    surfaces: [],
    mentionSources: [
      { id: 'members', title: '当前小队成员', hint: '小队成员', list: PREVIEW_MENTION_METHOD },
    ],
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
] as const;

export function createPreviewPluginFixture(input: {
  readonly pets: unknown;
  readonly retrieve: unknown;
  readonly thumbnail: unknown;
  readonly files: readonly PreviewFileRow[];
  /** 会话召唤了什么时 `@` 候选来源答的那几条（缺省即不答候选）。 */
  readonly mentions?: readonly Readonly<Record<string, unknown>>[];
}) {
  return {
    catalog: PREVIEW_PLUGIN_CATALOG,
    call(params: unknown): unknown {
      const call = params as { pluginId?: unknown; method?: unknown; params?: unknown } | undefined;
      if (call?.pluginId === 'fixture.desktop-pet' && call.method === 'desktop-pet.pets.list') {
        return input.pets;
      }
      if (call?.pluginId === PREVIEW_MENTION_OWNER && call.method === PREVIEW_MENTION_METHOD) {
        const summoned = (call.params as { summon?: unknown } | undefined)?.summon !== undefined;
        return { items: summoned ? (input.mentions ?? []) : [] };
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
      throw new Error('拒绝未声明的预览插件控制调用');
    },
  };
}
