/**
 * 一轮的交付物列表有上限。实时文件行在转录分组前合并，资料库补回的文件在棚内合并，
 * 两条路径都避免大量文件撑高单个助手轮次。文件仍可从资料库查看。
 */
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

/**
 * 回放时从**实时查询**补回来的一份文件（硬切 C3b）。
 *
 * 文件块走的是跑完就散的 agent 帧，不进会话日志：重开一条历史会话，转录里一行文件都
 * 没有。那一刻由组合根按会话查一次文件来源（今天是资料库的会话查询，C3c 起换成通用
 * 文件来源），按 `runId` 放回产出它的那一轮。**转录不认识这份记录从哪来**，只认这几格。
 */
export interface TranscriptFileRecord {
  /** 登记这份文件的插件。补行与实时行按 (owner, id) 去重；取内容也按它路由。 */
  readonly owner: string;
  readonly id: string;
  readonly name: string;
  readonly bytes?: number | undefined;
  /** 产出它的那一轮；没有就放不回任何一轮。 */
  readonly runId?: string | undefined;
}

/**
 * 去重用的文件键：**(owner, owner 给的不透明标识)**。实时行带着它（`pluginOwner` + `fileId`），
 * 回放补行来自通用文件来源、同样说得出 owner（硬切 C3c 收口）——不同 owner 撞上同一个
 * 不透明标识时两份都在，谁也盖不掉谁。
 */
export function fileKeyOf(row: GuiRow): string {
  return `${row.pluginOwner ?? ''}\u0000${row.fileId ?? row.id}`;
}

export function recordKeyOf(record: TranscriptFileRecord): string {
  return `${record.owner}\u0000${record.id}`;
}

/** 回放补回来的一行。`seq` 为 0：它不来自任何一帧，位置由所在那一轮决定。 */
export function historicalFileRowOf(record: TranscriptFileRecord): GuiRow {
  return {
    id: `file-history::${record.id}`,
    kind: 'file',
    seq: 0,
    frozen: true,
    fileId: record.id,
    pluginOwner: record.owner,
    name: record.name,
    ...(record.bytes === undefined ? {} : { bytes: record.bytes }),
  };
}

/**
 * 一轮最多列几件交付物。
 *
 * 10 是按「一屏之内看得完，且盖得住真实交付」取的：一份报告加上图表与原始数据也就是
 * 这个数量级。超过它的那些不是没了——资料库里一条不少，折叠行就是去那儿的入口。
 */
export const TURN_FILE_LIMIT = 10;

/** 这一行是"另有多少件没画出来"的那一行，不是一件真产物。 */
export function isFileOverflowRow(row: GuiRow): boolean {
  return row.kind === 'file' && row.overflow !== undefined;
}

/**
 * 折叠行。**`seq` 跟着被它顶替的那一行**：转录按 `seq` 定序，随手给 0 会把它甩到
 * 这一轮的最前面去。
 */
function overflowRowOf(key: string, hidden: number, seq: number, runId?: string): GuiRow {
  return {
    id: `file-overflow-${key}`,
    kind: 'file',
    seq,
    frozen: true,
    overflow: hidden,
    ...(runId === undefined ? {} : { runId }),
  };
}

/** 资料库补行时，去掉实时行及其折叠行已代表的同轮文件。 */
export function dedupeIdsByRunOf(
  shown: readonly GuiRow[],
  folded: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyMap<string, ReadonlySet<string>> {
  const byRun = new Map<string, Set<string>>();
  for (const row of shown) {
    if (row.kind !== 'file') {
      continue;
    }
    const key = row.runId ?? '';
    const known = byRun.get(key) ?? new Set<string>();
    if (isFileOverflowRow(row)) {
      // 折叠行代表着被它折起来的那一批，逐个记上。
      for (const id of folded.get(key) ?? []) {
        known.add(id);
      }
    } else {
      known.add(fileKeyOf(row));
    }
    byRun.set(key, known);
  }
  return byRun;
}

/** 这一轮的产物有几件。**按 `runId` 分组**：一份转录里有很多轮，各折各的。 */
function fileCountsOf(rows: readonly GuiRow[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.kind !== 'file') {
      continue;
    }
    const key = row.runId ?? '';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export interface CollapsedRows {
  readonly rows: readonly GuiRow[];
  /**
   * 每一轮**被折起来**的那些行标识。
   *
   * 交出来是因为下游要区分「被折叠行代表了」与「被窗口切掉了」——两者在折叠后的数组里
   * 长得一模一样（都是"不在这儿"），而前者有交代、后者必须由资料库补回来。
   */
  readonly folded: ReadonlyMap<string, ReadonlySet<string>>;
}

/**
 * 把每一轮的产物行折到上限以内，**保持它们原来的位置**。
 *
 * 第 `limit + 1` 行的位置换成折叠行，再往后的一概丢弃。丢弃的是**呈现**，不是记录：
 * 资料库那一页是全量视图，一条都不少。
 */
export function collapseTurnFiles(
  rows: readonly GuiRow[],
  limit: number = TURN_FILE_LIMIT,
): CollapsedRows {
  const counts = fileCountsOf(rows);
  if ([...counts.values()].every((count) => count <= limit)) {
    return { rows, folded: new Map() };
  }
  const seen = new Map<string, number>();
  const folded = new Map<string, Set<string>>();
  const kept: GuiRow[] = [];
  for (const row of rows) {
    if (row.kind !== 'file') {
      kept.push(row);
      continue;
    }
    const key = row.runId ?? '';
    const index = seen.get(key) ?? 0;
    seen.set(key, index + 1);
    if (index < limit) {
      kept.push(row);
      continue;
    }
    folded.set(key, (folded.get(key) ?? new Set<string>()).add(fileKeyOf(row)));
    if (index === limit) {
      kept.push(overflowRowOf(key, (counts.get(key) ?? 0) - limit, row.seq, row.runId));
    }
  }
  return { rows: kept, folded };
}

/**
 * 棚里这一批的最终形态：至多 `limit` 行真产物，外加一行交代还剩多少。
 *
 * **已经折过的那一行要把计数带过来**：实时那一路（已过 {@link collapseTurnFiles}）
 * 与历史那一路（从资料库直接挂上来）在这里合流，各带一部分被省略的数量。把它当成
 * 一件普通产物画进去，用户看到的就是「另有 1190 份」旁边还有一件叫不出名字的东西。
 */
export function shelfFiles(
  rows: readonly GuiRow[],
  limit: number = TURN_FILE_LIMIT,
): readonly GuiRow[] {
  const files = rows.filter((row) => !isFileOverflowRow(row));
  const folded = rows.filter(isFileOverflowRow).reduce((sum, row) => sum + (row.overflow ?? 0), 0);
  const hidden = folded + Math.max(files.length - limit, 0);
  const kept = files.slice(0, limit);
  if (hidden === 0) {
    return kept;
  }
  const last = kept.at(-1);
  return [...kept, overflowRowOf('shelf', hidden, last?.seq ?? 0, last?.runId)];
}
