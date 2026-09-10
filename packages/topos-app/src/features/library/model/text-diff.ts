/**
 * 两份文本的**逐行差异**。
 *
 * 仓里没有现成的可复用件：应用侧唯一一处差异呈现是外部任务详情里的
 * `<pre>{preview.patch}</pre>`——那是宿主用 `git diff` 出的补丁原文，没有分类、没有行号、
 * 也拿不到（它只在隔离工作树那一档存在，而内嵌卡手上是两份**产物内容**，不是补丁）。
 * `@topos/plugin-external-agent` 的 `git-diff.ts` 同理，在 Node 侧、要真实 Git 仓库。
 * 所以这一份是自己写的，放在 `features/library/model` 是因为「我的文件」的版本对照
 * 将来要的是同一件东西。
 *
 * **纯函数、无依赖**：进来两段字符串，出去一份可渲染的结构。呈现层不做任何计算。
 */

/** 一行在差异里的身份。`context` 是两侧都有的未变行。 */
export type DiffLineKind = 'context' | 'added' | 'removed';

export interface DiffLine {
  readonly kind: DiffLineKind;
  readonly text: string;
  /** 改前的行号（1 起）。新增行没有。 */
  readonly before?: number;
  /** 改后的行号（1 起）。删除行没有。 */
  readonly after?: number;
  /**
   * 这一行与相邻另一侧的某一行**成对**，也就是"改"而不是"纯增 / 纯删"。
   *
   * 判据是位置而不是内容相似度：一处变更块里前 `min(删, 增)` 行两两配对。相似度算法
   * 能配得更准，但它会把"删掉一段、另加一段无关的"也配成"改"——而那正好是最需要
   * 一眼看出区别的一档。
   */
  readonly paired?: boolean;
}

/** 一段变更及其上下文。`skipped` 是它之前被折起来的未变行数。 */
export interface DiffHunk {
  readonly skipped: number;
  readonly lines: readonly DiffLine[];
}

export type TextDiff =
  | {
      readonly status: 'ready';
      readonly hunks: readonly DiffHunk[];
      readonly added: number;
      readonly removed: number;
      readonly changed: number;
    }
  | { readonly status: 'identical' }
  | { readonly status: 'too-large'; readonly lines: number };

/**
 * 逐行差异的规模上限（格子数）。
 *
 * LCS 是 O(n×m)：两份各 3000 行就是 900 万格，在渲染进程里跑等于把一帧卡死。
 * 先掐掉公共前后缀之后还超过这个数的，一律不算——**降级要说出来**，
 * 呈现层据此给「未生成逐行差异」那一档，而不是转圈。
 */
const CELL_LIMIT = 4_000_000;

/** 每处变更上下各留几行未变内容。3 是 `git diff` 的缺省，读的人对它有肌肉记忆。 */
const CONTEXT = 3;

function splitLines(text: string): readonly string[] {
  return text.split(/\r?\n/u);
}

type Op = 'same' | 'add' | 'del';

/** 最长公共子序列的回溯表。只在规模已经过闸之后调用。 */
function lcsTable(before: readonly string[], after: readonly string[]): Uint32Array {
  const rows = before.length + 1;
  const cols = after.length + 1;
  const table = new Uint32Array(rows * cols);
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      const at = i * cols + j;
      table[at] =
        before[i] === after[j]
          ? table[at + cols + 1]! + 1
          : Math.max(table[at + cols]!, table[at + 1]!);
    }
  }
  return table;
}

function lcsOps(before: readonly string[], after: readonly string[]): readonly Op[] {
  const cols = after.length + 1;
  const table = lcsTable(before, after);
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      ops.push('same');
      i += 1;
      j += 1;
    } else if (table[(i + 1) * cols + j]! >= table[i * cols + j + 1]!) {
      ops.push('del');
      i += 1;
    } else {
      ops.push('add');
      j += 1;
    }
  }
  for (; i < before.length; i += 1) {
    ops.push('del');
  }
  for (; j < after.length; j += 1) {
    ops.push('add');
  }
  return ops;
}

/** 操作序列 → 带行号的行。公共前缀那一段的行号偏移由 `offset` 补回来。 */
function linesOf(
  ops: readonly Op[],
  before: readonly string[],
  after: readonly string[],
  offset: { before: number; after: number },
): DiffLine[] {
  const lines: DiffLine[] = [];
  let bi = 0;
  let ai = 0;
  for (const op of ops) {
    if (op === 'same') {
      lines.push({
        kind: 'context',
        text: before[bi]!,
        before: offset.before + bi + 1,
        after: offset.after + ai + 1,
      });
      bi += 1;
      ai += 1;
    } else if (op === 'del') {
      lines.push({ kind: 'removed', text: before[bi]!, before: offset.before + bi + 1 });
      bi += 1;
    } else {
      lines.push({ kind: 'added', text: after[ai]!, after: offset.after + ai + 1 });
      ai += 1;
    }
  }
  return lines;
}

/** 一处变更块里前 `min(删, 增)` 行两两配对，标成「改」。 */
function pairChanges(lines: readonly DiffLine[]): DiffLine[] {
  const out = [...lines];
  let start = 0;
  while (start < out.length) {
    if (out[start]!.kind === 'context') {
      start += 1;
      continue;
    }
    let end = start;
    while (end < out.length && out[end]!.kind !== 'context') {
      end += 1;
    }
    const removed = out.slice(start, end).filter((line) => line.kind === 'removed');
    const added = out.slice(start, end).filter((line) => line.kind === 'added');
    const pairs = Math.min(removed.length, added.length);
    for (let k = 0; k < pairs; k += 1) {
      const before = removed[k]!;
      const after = added[k]!;
      out[out.indexOf(before)] = { ...before, paired: true };
      out[out.indexOf(after)] = { ...after, paired: true };
    }
    start = end;
  }
  return out;
}

/** 只留变更前后各 `CONTEXT` 行，中间大段未变内容折成 hunk 之间的 `skipped`。 */
function hunksOf(lines: readonly DiffLine[]): DiffHunk[] {
  const keep = new Set<number>();
  lines.forEach((line, index) => {
    if (line.kind === 'context') {
      return;
    }
    for (let k = index - CONTEXT; k <= index + CONTEXT; k += 1) {
      if (k >= 0 && k < lines.length) {
        keep.add(k);
      }
    }
  });
  const hunks: DiffHunk[] = [];
  let current: DiffLine[] = [];
  let skipped = 0;
  let pending = 0;
  for (let index = 0; index < lines.length; index += 1) {
    if (!keep.has(index)) {
      pending += 1;
      continue;
    }
    if (current.length === 0) {
      skipped = pending;
    } else if (pending > 0) {
      hunks.push({ skipped, lines: current });
      current = [];
      skipped = pending;
    }
    pending = 0;
    current.push(lines[index]!);
  }
  if (current.length > 0) {
    hunks.push({ skipped, lines: current });
  }
  return hunks;
}

function countsOf(lines: readonly DiffLine[]) {
  const added = lines.filter((line) => line.kind === 'added' && line.paired !== true).length;
  const removed = lines.filter((line) => line.kind === 'removed' && line.paired !== true).length;
  const changed = lines.filter((line) => line.kind === 'removed' && line.paired === true).length;
  return { added, removed, changed };
}

/**
 * 算差异。
 *
 * **先掐公共前后缀再上 LCS**：真实改动多半是长文件里的几行，掐完之后要比的常常只剩
 * 几十行——这一步决定了「一份三千行的文件改了两行」走的是快路而不是 `too-large`。
 */
export function textDiff(beforeText: string, afterText: string): TextDiff {
  if (beforeText === afterText) {
    return { status: 'identical' };
  }
  const before = splitLines(beforeText);
  const after = splitLines(afterText);
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) {
    head += 1;
  }
  let tail = 0;
  while (
    tail < before.length - head &&
    tail < after.length - head &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  ) {
    tail += 1;
  }
  const midBefore = before.slice(head, before.length - tail);
  const midAfter = after.slice(head, after.length - tail);
  if ((midBefore.length + 1) * (midAfter.length + 1) > CELL_LIMIT) {
    return { status: 'too-large', lines: Math.max(before.length, after.length) };
  }
  const body = pairChanges(
    linesOf(lcsOps(midBefore, midAfter), midBefore, midAfter, { before: head, after: head }),
  );
  const context = (index: number, source: readonly string[], offset: number): DiffLine => ({
    kind: 'context',
    text: source[index]!,
    before: index + 1 - offset,
    after: index + 1,
  });
  const lines = [
    ...before.slice(0, head).map((_, index) => context(index, before, 0)),
    ...body,
    ...after.slice(after.length - tail).map((text, index): DiffLine => {
      const at = after.length - tail + index;
      return { kind: 'context', text, before: before.length - tail + index + 1, after: at + 1 };
    }),
  ];
  return { status: 'ready', hunks: hunksOf(lines), ...countsOf(lines) };
}
