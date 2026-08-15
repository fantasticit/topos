/**
 * 零匹配时的**最接近候选**（design D5，`Edit` 的第二条前置约束）。
 *
 * 只回一句「未匹配」等于让模型再猜一次，而它下一次多半会猜出一段同样不存在的文本；
 * 回一段真实存在的相邻片段与它的行号，模型能当场看出自己错在缩进、错在参数名，
 * 还是错在改错了文件。
 *
 * ## 算法：滑动窗口 + 字符二元组 Dice 系数，增量维护
 *
 * 窗口固定为「与待查文本相同的行数」，在文件上逐行滑动，用二元组多重集的
 * Dice 系数 `2·|A∩B| / (|A|+|B|)` 打分。选它的理由：
 *
 *  - **对缩进、改名、少一行这类真实错法敏感度合适**，不像整行相等那样非黑即白；
 *  - **可增量维护**：窗口右移时只需加入新进来那一行的二元组、移除滑出去那一行的，
 *    交集计数同步加减。于是**总代价是 O(文件字符数 + 待查字符数)，与窗口大小无关**。
 *    朴素实现对每个窗口重算一次是 O(行数 × 待查字符数)，一个几千行的文件配上
 *    几十行的待查文本就要跑上亿次字符操作——那会让「编辑失败」变成一次可观的停顿。
 *
 * 一处刻意的近似：二元组按**行**计算（每行末尾补一个换行符），跨行接缝处的那一个
 * 二元组不计入。对一个模糊打分器而言，这点误差换来的是增量维护的可能性。
 */

export interface SnippetCandidate {
  /** 1 起的起始行号。 */
  readonly startLine: number;
  /** 1 起的结束行号（含）。 */
  readonly endLine: number;
  /** Dice 系数，`(0, 1]`。 */
  readonly score: number;
  /** 片段正文，超过 `MAX_SNIPPET_LINES` 行时截断并标注。 */
  readonly text: string;
}

export interface ClosestOptions {
  /** 最多返回几条，缺省 3。 */
  readonly limit?: number | undefined;
}

const DEFAULT_LIMIT = 3;

/** 单条候选的行数上限：候选是给模型定位用的锚点，不是把半个文件搬回上下文。 */
const MAX_SNIPPET_LINES = 40;

const OMITTED = '……[候选片段过长，此处省略]';

type Counter = Map<string, number>;

function countBigrams(text: string, into: Counter): number {
  let total = 0;
  for (let index = 0; index + 1 < text.length; index += 1) {
    const gram = text.slice(index, index + 2);
    into.set(gram, (into.get(gram) ?? 0) + 1);
    total += 1;
  }
  return total;
}

/** 每行按 `行 + \n` 取二元组，空行因此也贡献一个（长度 1 时为零个）。 */
function lineBigrams(lines: readonly string[]): readonly (readonly string[])[] {
  return lines.map((line) => {
    const source = `${line}\n`;
    const grams: string[] = [];
    for (let index = 0; index + 1 < source.length; index += 1) {
      grams.push(source.slice(index, index + 2));
    }
    return grams;
  });
}

/** 滑动窗口的可变状态。加减一行只动它，因此每个字符在整趟里只被处理常数次。 */
class Window {
  private readonly counts: Counter = new Map();

  private intersection = 0;

  private total = 0;

  constructor(private readonly need: Counter) {}

  add(grams: readonly string[]): void {
    for (const gram of grams) {
      const next = (this.counts.get(gram) ?? 0) + 1;
      this.counts.set(gram, next);
      this.total += 1;
      if (next <= (this.need.get(gram) ?? 0)) {
        this.intersection += 1;
      }
    }
  }

  remove(grams: readonly string[]): void {
    for (const gram of grams) {
      const current = this.counts.get(gram) ?? 0;
      if (current <= (this.need.get(gram) ?? 0)) {
        this.intersection -= 1;
      }
      this.counts.set(gram, current - 1);
      this.total -= 1;
    }
  }

  dice(needTotal: number): number {
    const denominator = needTotal + this.total;
    return denominator === 0 ? 0 : (2 * this.intersection) / denominator;
  }
}

function snippetOf(lines: readonly string[], start: number, size: number): string {
  if (size <= MAX_SNIPPET_LINES) {
    return lines.slice(start, start + size).join('\n');
  }
  return [...lines.slice(start, start + MAX_SNIPPET_LINES - 1), OMITTED].join('\n');
}

/** 贪心挑不重叠的前 N 条：三段几乎一样的上下文对模型没有信息量。 */
function pickDisjoint(
  scored: readonly { readonly start: number; readonly score: number }[],
  size: number,
  limit: number,
): readonly { readonly start: number; readonly score: number }[] {
  const chosen: { start: number; score: number }[] = [];
  for (const candidate of scored) {
    if (chosen.length >= limit) {
      break;
    }
    const overlaps = chosen.some(
      (taken) => candidate.start < taken.start + size && taken.start < candidate.start + size,
    );
    if (!overlaps) {
      chosen.push(candidate);
    }
  }
  return chosen;
}

/**
 * 在 `haystack` 里找出与 `needle` 最接近的若干片段。
 *
 * 相似度为零的窗口一律不返回：硬凑一个候选比不给候选更糟，模型会当真。
 */
export function findClosestSnippets(
  haystack: string,
  needle: string,
  options: ClosestOptions = {},
): readonly SnippetCandidate[] {
  const need: Counter = new Map();
  const needleLines = needle.split('\n');
  // 与窗口同口径：逐行、每行补一个换行符。两边口径不一致的话，交集永远算少一截。
  const needTotal = needleLines.reduce((sum, line) => sum + countBigrams(`${line}\n`, need), 0);
  const lines = haystack.split('\n');
  if (needTotal === 0 || haystack === '') {
    return [];
  }

  const grams = lineBigrams(lines);
  const size = Math.max(1, Math.min(needleLines.length, lines.length));
  const window = new Window(need);
  const scored: { start: number; score: number }[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    window.add(grams[index] ?? []);
    if (index + 1 < size) {
      continue;
    }
    const start = index + 1 - size;
    scored.push({ score: window.dice(needTotal), start });
    window.remove(grams[start] ?? []);
  }

  scored.sort((left, right) => right.score - left.score || left.start - right.start);
  return pickDisjoint(
    scored.filter((candidate) => candidate.score > 0),
    size,
    options.limit ?? DEFAULT_LIMIT,
  ).map((candidate) => ({
    endLine: candidate.start + size,
    score: candidate.score,
    startLine: candidate.start + 1,
    text: snippetOf(lines, candidate.start, size),
  }));
}
