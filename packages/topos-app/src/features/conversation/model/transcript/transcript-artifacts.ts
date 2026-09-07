/**
 * **一轮的交付物列表有上限。**
 *
 * 实测原话：「在工作区随便放个文件，对话内容就展示错乱了」。那位用户把一个解压出来
 * 的整包放进了交付目录，轮次末的收录器把里面**每一个文件**都收成了一件产物，于是那
 * 一轮下面挂了上千行文件名——而转录的窗口只有 `TRANSCRIPT_WINDOW` 行（400），产物行
 * 与正文行共用它。用户看到的就是一屏文件名，模型说的话一个字都没有。
 *
 * 收录侧的闸门在 `@topos/plugin-artifact` 的 `OUTPUT_COLLECT_LIMIT`，这一份是另一半，
 * 而它**独立成立**：存量工作区里已经躺着几万条记录，只修收录救不了那些会话；何况闸门
 * 放行的 200 份画出来照样是一屏文件名。
 *
 * **两层各折一次，理由不同**：
 *
 *  1. {@link collapseTurnArtifacts} 折在**窗口截断之前**——晚一步，行就已经把 400 行
 *     窗口占满，正文在进棚之前已经被丢掉了；
 *  2. {@link shelfArtifacts} 折在棚里——历史回放那一路的产物不走事件、而是从资料库按
 *     `runId` 查出来直接挂到块上（`AppTranscript` 的 `artifactRowsByBlockOf`），它们
 *     根本不经过第 1 层。漏掉这一层的形态是"实时不刷屏、打开历史照样刷屏"。
 */
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

/**
 * 一轮最多列几件交付物。
 *
 * 10 是按「一屏之内看得完，且盖得住真实交付」取的：一份报告加上图表与原始数据也就是
 * 这个数量级。超过它的那些不是没了——资料库里一条不少，折叠行就是去那儿的入口。
 */
export const TURN_ARTIFACT_LIMIT = 10;

/** 这一行是"另有多少件没画出来"的那一行，不是一件真产物。 */
export function isArtifactOverflowRow(row: GuiRow): boolean {
  return row.kind === 'artifact' && row.overflow !== undefined;
}

/**
 * 折叠行。**`seq` 跟着被它顶替的那一行**：转录按 `seq` 定序，随手给 0 会把它甩到
 * 这一轮的最前面去。
 */
function overflowRowOf(key: string, hidden: number, seq: number, runId?: string): GuiRow {
  return {
    id: `artifact-overflow-${key}`,
    kind: 'artifact',
    seq,
    frozen: true,
    overflow: hidden,
    ...(runId === undefined ? {} : { runId }),
  };
}

/**
 * 每一轮**折叠之前**都有哪些产物行（行标识，不是产物标识）。
 *
 * **这份集合是给去重用的，因此必须在折叠之前取。** 同一件产物在实时会话里会从两条路
 * 到达同一个块：转录事件插一行，`live-state.ts` 同时把它塞进资料库、`AppTranscript`
 * 再按 `runId` 从资料库取一遍。去重靠的是行标识——而折叠把被省略的那些行从数组里删掉
 * 了，只拿折叠后的行去重，被折起来的那些会从资料库那一路原样回来：既进棚、又已经被
 * 折叠行计过一次，用户看到的份数**是真实值的两倍**（实测 1200 件报成 2380）。
 */
function artifactIdsByRunOf(rows: readonly GuiRow[]): ReadonlyMap<string, ReadonlySet<string>> {
  const byRun = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.kind !== 'artifact') {
      continue;
    }
    const key = row.runId ?? '';
    const known = byRun.get(key) ?? new Set<string>();
    known.add(row.id);
    byRun.set(key, known);
  }
  return byRun;
}

/** 这一轮在**屏幕上**还有没有产物行（折叠行也算——它代表着被省略的那些）。 */
function runsWithArtifactsOf(rows: readonly GuiRow[]): ReadonlySet<string> {
  return new Set(rows.filter((row) => row.kind === 'artifact').map((row) => row.runId ?? ''));
}

/**
 * 资料库那一路该按哪些标识去重。**两个入参分属两个时刻，缺一不可**：
 *
 * - `before` 是**折叠之前**的行。折叠会把被省略的标识删掉，只拿折叠后的去重，被折起来
 *   的那些会从资料库原样回来，份数报成两倍（1200 报 2380）。
 * - `shown` 是**裁窗之后**真正会画出来的行。一轮的产物行排在前面、后面跟着几百行内容
 *   时，它们早被 `windowRows` 切掉了；这时若还按 `before` 去滤，资料库那一路会被滤成
 *   空——这一轮的产物**整块消失**，且没有任何一处说得出少了什么。
 *
 * 所以只有「屏幕上这一轮还有产物行」的那些轮次才参与去重：那时折叠行代表着全部，
 * 资料库那一路是多余的。其余轮次一个都不滤，让资料库把它们补回来。
 */
export function dedupeIdsByRunOf(
  before: readonly GuiRow[],
  shown: readonly GuiRow[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const visible = runsWithArtifactsOf(shown);
  return new Map([...artifactIdsByRunOf(before)].filter(([runId]) => visible.has(runId)));
}

/** 这一轮的产物有几件。**按 `runId` 分组**：一份转录里有很多轮，各折各的。 */
function artifactCountsOf(rows: readonly GuiRow[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.kind !== 'artifact') {
      continue;
    }
    const key = row.runId ?? '';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * 把每一轮的产物行折到上限以内，**保持它们原来的位置**。
 *
 * 第 `limit + 1` 行的位置换成折叠行，再往后的一概丢弃。丢弃的是**呈现**，不是记录：
 * 资料库那一页是全量视图，一条都不少。
 */
export function collapseTurnArtifacts(
  rows: readonly GuiRow[],
  limit: number = TURN_ARTIFACT_LIMIT,
): readonly GuiRow[] {
  const counts = artifactCountsOf(rows);
  if ([...counts.values()].every((count) => count <= limit)) {
    return rows;
  }
  const seen = new Map<string, number>();
  const kept: GuiRow[] = [];
  for (const row of rows) {
    if (row.kind !== 'artifact') {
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
    if (index === limit) {
      kept.push(overflowRowOf(key, (counts.get(key) ?? 0) - limit, row.seq, row.runId));
    }
  }
  return kept;
}

/**
 * 棚里这一批的最终形态：至多 `limit` 行真产物，外加一行交代还剩多少。
 *
 * **已经折过的那一行要把计数带过来**：实时那一路（已过 {@link collapseTurnArtifacts}）
 * 与历史那一路（从资料库直接挂上来）在这里合流，各带一部分被省略的数量。把它当成
 * 一件普通产物画进去，用户看到的就是「另有 1190 份」旁边还有一件叫不出名字的东西。
 */
export function shelfArtifacts(
  rows: readonly GuiRow[],
  limit: number = TURN_ARTIFACT_LIMIT,
): readonly GuiRow[] {
  const files = rows.filter((row) => !isArtifactOverflowRow(row));
  const folded = rows
    .filter(isArtifactOverflowRow)
    .reduce((sum, row) => sum + (row.overflow ?? 0), 0);
  const hidden = folded + Math.max(files.length - limit, 0);
  const kept = files.slice(0, limit);
  if (hidden === 0) {
    return kept;
  }
  const last = kept.at(-1);
  return [...kept, overflowRowOf('shelf', hidden, last?.seq ?? 0, last?.runId)];
}
