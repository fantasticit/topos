/**
 * **一轮的交付物列表有上限。**
 *
 * 实测原话：「在工作区随便放个文件，对话内容就展示错乱了」。那位用户把一个解压出来
 * 的整包放进了交付目录，轮次末的收录器把里面**每一个文件**都收成了一件产物，于是那
 * 一轮下面挂了上千行文件名——而转录的窗口只有 `TRANSCRIPT_WINDOW` 行（400），产物行
 * 与正文行共用它。用户看到的就是一屏文件名，模型说的话一个字都没有。
 *
 * 收录侧**不设任何上限**（做过一道体量闸门，已撤销，见
 * `openspec/changes/topos-artifact-collect-guard/design.md` 的 D1–D3b）——也就是说交付目录
 * 里躺着多少，转录就会收到多少条 `artifact.published`。屏幕这一侧因此必须自己封顶，
 * 而且它**本来就独立成立**：存量工作区里已经躺着几万条记录，收录侧怎么改都救不了那些会话。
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
 * 资料库那一路该按哪些标识去重：**这一轮已经在屏幕上有交代的那些**。
 *
 * 一件产物在屏幕上"有交代"只有两种形态——它自己那一行画出来了，或者它被折进了那条
 * 「另有 N 份」里。除此以外的都得让资料库把它补回来，否则就是默默少几行。
 *
 * 三个时刻缺一不可，各自对应踩过的一个坑：
 *
 * - **折叠之前**的标识（`folded`）：折叠把被省略的行删掉了，只拿折叠后的去重，被折起来
 *   的那些会从资料库原样回来——既进棚、又已经被折叠行计过一次，份数报成两倍
 *   （实测 1200 报 2380）。
 * - **裁窗之后**真正画出来的行（`shown`）：一轮的产物行排在前面、后面跟着几百行内容时，
 *   它们早被 `windowRows` 切掉了。这时若还按折叠前的全集去滤，这一轮的产物**整块消失**。
 * - **窗口切在中间**那一档：还剩几行真产物 + 那条折叠行。被切掉的真行既没画、也不在
 *   折叠计数里（`hidden` 恒为 `N - 上限`）——20 件里屏幕上只认得出 12 件，静默少 8 件。
 *   所以这里取的是**并集**而不是"这一轮有没有行"这个开关：折叠行在场只能证明被折的那些
 *   有交代，证明不了被窗口切掉的那些。
 */
export function dedupeIdsByRunOf(
  shown: readonly GuiRow[],
  folded: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyMap<string, ReadonlySet<string>> {
  const byRun = new Map<string, Set<string>>();
  for (const row of shown) {
    if (row.kind !== 'artifact') {
      continue;
    }
    const key = row.runId ?? '';
    const known = byRun.get(key) ?? new Set<string>();
    if (isArtifactOverflowRow(row)) {
      // 折叠行代表着被它折起来的那一批，逐个记上。
      for (const id of folded.get(key) ?? []) {
        known.add(id);
      }
    } else {
      known.add(row.id);
    }
    byRun.set(key, known);
  }
  return byRun;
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
export function collapseTurnArtifacts(
  rows: readonly GuiRow[],
  limit: number = TURN_ARTIFACT_LIMIT,
): CollapsedRows {
  const counts = artifactCountsOf(rows);
  if ([...counts.values()].every((count) => count <= limit)) {
    return { rows, folded: new Map() };
  }
  const seen = new Map<string, number>();
  const folded = new Map<string, Set<string>>();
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
    folded.set(key, (folded.get(key) ?? new Set<string>()).add(row.id));
    if (index === limit) {
      kept.push(overflowRowOf(key, (counts.get(key) ?? 0) - limit, row.seq, row.runId));
    }
  }
  return { rows: kept, folded };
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
