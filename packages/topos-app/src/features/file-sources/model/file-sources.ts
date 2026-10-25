/**
 * **通用文件来源**（U15，design §23.19）。
 *
 * 平台不认识任何「产物」「资料库」：插件在 manifest 里登记一份来源（标题 + 列举 / 取内容等
 * 几个本插件的 control），命令面板、`@` 候选、会话检视「产出」与转录回放只读这一种条目。
 *
 * **一个文件的身份是 (owner, id)**：`owner` 是登记它的那个插件，`id` 是那个插件给的不透明值。
 * 取内容、缩略图、说明、定位一律带着 owner 去问那一个插件——没有 owner 的裸 id 不取。
 */
/** 目录行里这一层只认的那几格（与插件目录解码结果同形，不依赖目录那个功能模块）。 */
interface CatalogRowWithSources {
  readonly id: string;
  readonly state: string;
  readonly fileSources?:
    | readonly {
        readonly id: string;
        readonly title: string;
        readonly list: string;
        readonly read: string;
        readonly originalDownload?: boolean | undefined;
        readonly thumbnail?: string | undefined;
        readonly explain?: string | undefined;
        readonly reveal?: string | undefined;
        readonly surface?: string | undefined;
      }[]
    | undefined;
}

export interface FileSource {
  /** 登记这份来源的插件。 */
  readonly owner: string;
  readonly id: string;
  readonly title: string;
  readonly list: string;
  readonly read: string;
  readonly originalDownload?: boolean | undefined;
  readonly thumbnail?: string | undefined;
  readonly explain?: string | undefined;
  readonly reveal?: string | undefined;
  /** 「在……中查看」打开的本插件 route 槽界面。 */
  readonly surface?: string | undefined;
}

/** 指向一份文件：owner 必填。`workspaceId` 是它的出处（跨工作区的列表里必须带）。 */
export interface FileRef {
  readonly owner: string;
  readonly id: string;
  readonly workspaceId?: string | undefined;
}

export interface FileEntry extends FileRef {
  /** 来自哪一份来源（同一插件可登记多份）。实时帧里的文件说不出来源，缺省。 */
  readonly source?: string | undefined;
  readonly name: string;
  readonly bytes?: number | undefined;
  readonly mediaType?: string | undefined;
  readonly sessionId?: string | undefined;
  readonly runId?: string | undefined;
  readonly updatedAt: number;
  /** 来源给的类型文字（预览栏头部那一格），平台原样显示。 */
  readonly typeLabel?: string | undefined;
  /** 内容已不可取回（只剩记录）。 */
  readonly removed?: boolean | undefined;
}

/** 一次列举：条目 + 来源按上限**没有回**的件数（界面要把它说出来）。 */
export interface FilePage {
  readonly entries: readonly FileEntry[];
  readonly omitted: number;
}

const LIVE_STATES = new Set(['active', 'degraded']);

/** 目录里正在运行的插件登记的来源，按 (owner, id) 字典序——顺序不取决于目录先后。 */
export function fileSourcesOf(catalog: readonly CatalogRowWithSources[]): readonly FileSource[] {
  return catalog
    .filter((plugin) => LIVE_STATES.has(plugin.state))
    .flatMap((plugin) =>
      (plugin.fileSources ?? []).map((source) => ({ owner: plugin.id, ...source })),
    )
    .sort((a, b) =>
      a.owner === b.owner ? a.id.localeCompare(b.id) : a.owner.localeCompare(b.owner),
    );
}

/** 去重与查找用的键：带 owner——不同插件撞上同一个不透明标识互不相干。 */
export function fileKeyOf(ref: Pick<FileRef, 'owner' | 'id'>): string {
  return `${ref.owner}\u0000${ref.id}`;
}

export function sourceOfOwner(
  sources: readonly FileSource[],
  owner: string,
): FileSource | undefined {
  return sources.find((source) => source.owner === owner);
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function countOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function entryOf(value: unknown, source: FileSource): FileEntry | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const row = value as Record<string, unknown>;
  const id = textOf(row.id);
  const name = textOf(row.name);
  if (id === undefined || name === undefined) {
    return null;
  }
  const optional = {
    bytes: countOf(row.bytes),
    mediaType: textOf(row.mediaType),
    sessionId: textOf(row.sessionId),
    runId: textOf(row.runId),
    workspaceId: textOf(row.workspaceId),
    typeLabel: textOf(row.typeLabel),
    removed: row.removed === true ? true : undefined,
  };
  return {
    owner: source.owner,
    source: source.id,
    id,
    name,
    updatedAt: countOf(row.updatedAt) ?? 0,
    ...Object.fromEntries(Object.entries(optional).filter(([, one]) => one !== undefined)),
  };
}

/**
 * 一份来源的列举答复 → 条目。**宽进**：缺标识或名称整条丢，其余非法格当缺席，未知字段
 * 不带过来，至多 `limit` 条（来源多答的也截掉——上限是这一页唯一的性能闸）。
 */
export function filePageOf(value: unknown, source: FileSource, limit: number): FilePage {
  const page =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const rows = Array.isArray(page.items) ? page.items : [];
  const entries = rows.flatMap((row) => {
    const parsed = entryOf(row, source);
    return parsed === null ? [] : [parsed];
  });
  const kept = entries.slice(0, limit);
  const total = countOf(page.total) ?? entries.length;
  return { entries: kept, omitted: Math.max(0, total - kept.length) };
}
