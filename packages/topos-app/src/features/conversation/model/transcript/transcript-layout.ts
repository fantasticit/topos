import {
  collapseTurnFiles,
  dedupeIdsByRunOf,
  fileKeyOf,
  recordKeyOf,
  type TranscriptFileRecord,
} from './transcript-files.js';
import { historicalFilesByBlockOf } from './transcript-history-files.js';
import { groupTurns, surfaceRows } from './transcript-model.js';
import type { GuiRow, TranscriptBlock, TranscriptState } from './transcript-types.js';

export interface TranscriptLayoutInput {
  readonly rows: TranscriptState['rows'];
  readonly durations: readonly (number | undefined)[];
  readonly statuses: readonly (string | undefined)[];
  readonly finishedAts: readonly (number | undefined)[];
  readonly runIds: readonly (string | undefined)[];
  readonly sessionFiles: readonly TranscriptFileRecord[];
}

export type TranscriptLayout = ReturnType<typeof transcriptLayoutOf>;

/** 转录从行到块的那条派生链。纯函数，由 `TranscriptPaneView` 按输入记忆。 */
export function transcriptLayoutOf(input: TranscriptLayoutInput) {
  // 完整轮次同时供目录、历史归属和虚拟器使用。视口只限制正文挂载，不裁剪历史。
  const collapsed = collapseTurnFiles(surfaceRows(input.rows));
  const blocks = groupTurns(collapsed.rows);
  const historicalIndexes = historicalIndexesOf(blocks, input.runIds);
  const durationByRowId = assistantValuesByRowIdOf(blocks, historicalIndexes, input.durations);
  const statusByRowId = assistantValuesByRowIdOf(blocks, historicalIndexes, input.statuses);
  const finishedAtByRowId = assistantValuesByRowIdOf(blocks, historicalIndexes, input.finishedAts);
  // 回放行带的是投影现编的轮次标识；本轮改动卡（U07）要的是原运行标识。
  const runIdByRowId = assistantValuesByRowIdOf(blocks, historicalIndexes, input.runIds);
  const dedupeIdsByRun = dedupeIdsByRunOf(collapsed.rows, collapsed.folded);
  /*
   * 实时那一路已经标成旧版的文件，回放补行里也不该再出现：两路说的是同一份文件。
   */
  const superseded = new Set(
    input.rows.filter((row) => row.kind === 'file' && row.status === 'superseded').map(fileKeyOf),
  );
  const files = input.sessionFiles.filter((item) => !superseded.has(recordKeyOf(item)));
  const historicalFilesByBlock = historicalFilesByBlockOf(
    blocks,
    historicalIndexes,
    input.runIds,
    files,
    dedupeIdsByRun,
  );
  return {
    blocks,
    durationByRowId,
    statusByRowId,
    finishedAtByRowId,
    runIdByRowId,
    historicalFilesByBlock,
  };
}

/**
 * **流式增量只换那一行所在的轮次，不重走整条派生链。**
 *
 * 当前会话每来一个 delta 行数组都会换，而上面那条链是对全部行的十来遍遍历：会话越长，
 * 每个 token 越慢。一个 delta 只改一行未定稿正文的文字；这时其余各轮的块原样沿用（身份
 * 不变，下游 `memo` 才命中），只把那一行换进它所在的轮次。别的变化（增删行、定稿、
 * 换发言者、历史列变化）一律走完整派生。
 */
export function nextTranscriptLayout(
  previous:
    { readonly input: TranscriptLayoutInput; readonly layout: TranscriptLayout } | undefined,
  input: TranscriptLayoutInput,
): TranscriptLayout {
  return (
    (previous && reuseForTextDelta(previous.input, previous.layout, input)) ??
    transcriptLayoutOf(input)
  );
}

function reuseForTextDelta(
  before: TranscriptLayoutInput,
  layout: TranscriptLayout,
  input: TranscriptLayoutInput,
): TranscriptLayout | undefined {
  if (
    before.durations !== input.durations ||
    before.statuses !== input.statuses ||
    before.finishedAts !== input.finishedAts ||
    before.runIds !== input.runIds ||
    before.sessionFiles !== input.sessionFiles
  ) {
    return undefined;
  }
  const changed = singleChangedIndex(before.rows, input.rows);
  const old = changed === undefined ? undefined : before.rows[changed];
  const next = changed === undefined ? undefined : input.rows[changed];
  if (old === undefined || next === undefined || !isTextDelta(old, next)) {
    return undefined;
  }
  let blockIndex = layout.blocks.length - 1;
  while (blockIndex >= 0 && !blockHolds(layout.blocks[blockIndex], old)) {
    blockIndex -= 1;
  }
  const block = layout.blocks[blockIndex];
  if (block?.kind !== 'assistant') {
    return undefined;
  }
  const blocks: TranscriptBlock[] = [...layout.blocks];
  blocks[blockIndex] = {
    kind: 'assistant',
    rows: block.rows.map((row) => (row === old ? next : row)),
  };
  return { ...layout, blocks };
}

function blockHolds(block: TranscriptBlock | undefined, row: GuiRow): boolean {
  return block?.kind === 'assistant' && block.rows.includes(row);
}

function singleChangedIndex(
  before: readonly GuiRow[],
  after: readonly GuiRow[],
): number | undefined {
  if (before.length !== after.length) {
    return undefined;
  }
  let found: number | undefined;
  for (let index = 0; index < after.length; index += 1) {
    if (before[index] !== after[index]) {
      if (found !== undefined) {
        return undefined;
      }
      found = index;
    }
  }
  return found;
}

const DELTA_FIELDS: ReadonlySet<string> = new Set(['text', 'preview']);

/** 只是一段未定稿的助手正文多了几个字：除正文外每个字段都没变。 */
function isTextDelta(before: GuiRow, after: GuiRow): boolean {
  if (
    before.kind !== 'text' ||
    after.kind !== 'text' ||
    before.frozen ||
    after.frozen ||
    before.role === 'user'
  ) {
    return false;
  }
  const fields = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...fields].every(
    (field) =>
      DELTA_FIELDS.has(field) ||
      (before as unknown as Record<string, unknown>)[field] ===
        (after as unknown as Record<string, unknown>)[field],
  );
}

/** 有真实标识时只按标识匹配；旧回放缺少原始标识时保留位置匹配。 */
function historicalIndexesOf(
  blocks: ReturnType<typeof groupTurns>,
  runIds: readonly (string | undefined)[],
): ReadonlyMap<string, number> {
  const byRun = new Map(
    runIds.flatMap((id, index) => (id === undefined ? [] : [[id, index] as const])),
  );
  const ownedRunIds = new Set(
    blocks.flatMap((block) =>
      block.kind === 'assistant' ? block.rows.map((row) => row.runId) : [],
    ),
  );
  // 无归属的回放提示不能通过位置回退抢走已由真实运行标识认领的结算或产物。
  ownedRunIds.delete(undefined);
  const indexes = new Map<string, number>();
  let runIndex = -1;
  let nextHostStartsRun = true;
  let seenUser = false;
  const hasUser = blocks.some((block) => block.kind === 'user');
  for (const block of blocks) {
    if (block.kind === 'user') {
      seenUser = true;
      nextHostStartsRun = true;
      continue;
    }
    if (block.rows[0]?.speaker !== undefined) {
      continue;
    }
    // 回放时首句前的准备过程可能包含插件卡、提示或工具行，并被合并成一个块。
    // 它不单独占运行序号，也不该凭历史结局生成重复的完成摘要。
    // 已有正文答复的块仍按独立运行处理。
    if (hasUser && !seenUser && block.rows.every((row) => row.kind !== 'text')) {
      continue;
    }
    if (nextHostStartsRun) {
      runIndex += 1;
      nextHostStartsRun = false;
    }
    const blockId = block.rows[0]?.id;
    if (blockId !== undefined) {
      const runId = block.rows.find((row) => row.runId !== undefined)?.runId;
      const fallbackIndex = ownedRunIds.has(runIds[runIndex]) ? undefined : runIndex;
      const index =
        runId === undefined || runId.startsWith('replay-') || byRun.size === 0
          ? fallbackIndex
          : byRun.get(runId);
      if (index !== undefined) {
        indexes.set(blockId, index);
      }
    }
  }
  return indexes;
}

function assistantValuesByRowIdOf<T>(
  blocks: ReturnType<typeof groupTurns>,
  indexes: ReadonlyMap<string, number>,
  values: readonly (T | undefined)[],
): ReadonlyMap<string, T> {
  const byRow = new Map<string, T>();
  for (const block of blocks) {
    if (block.kind !== 'assistant') {
      continue;
    }
    const index = indexes.get(block.rows[0]?.id ?? '');
    const value = index === undefined ? undefined : values[index];
    if (value !== undefined) {
      for (const row of block.rows) {
        byRow.set(row.id, value);
      }
    }
  }
  return byRow;
}
