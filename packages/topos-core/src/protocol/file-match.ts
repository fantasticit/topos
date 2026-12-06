/**
 * **`@` 引用文件时的模糊匹配与相关度。两端共用这一份。**
 *
 * 宿主在工作区里检索时用它挑出最相关的那一批，界面把检索结果与上传、会话产物合并后
 * 再用它排一次。两边各写一份的下场是：宿主按一种次序截断，界面按另一种次序展示，
 * 用户最想要的那一份恰好被宿主截掉。
 *
 * 分档（高到低）：名字完全相同、名字以查询开头、名字包含查询、路径包含查询、
 * 名字里按顺序出现查询的每个字符（可跳字）、路径里按顺序出现。跳字档里跳得越少越靠前。
 * 同分时路径短的在前，再同则保持原有次序。大小写不敏感。
 */

export interface FileMatchSubject {
  readonly name: string;
  readonly path: string;
}

/** 按顺序在 `text` 里找齐 `query` 的每个字符，返回被跳过的字符数；找不齐即 `undefined`。 */
function subsequenceGaps(query: string, text: string): number | undefined {
  let from = 0;
  let gaps = 0;
  let started = false;
  for (const char of query) {
    const at = text.indexOf(char, from);
    if (at === -1) {
      return undefined;
    }
    if (started) {
      gaps += at - from;
    }
    started = true;
    from = at + char.length;
  }
  return gaps;
}

function gapScore(base: number, gaps: number | undefined): number | undefined {
  return gaps === undefined ? undefined : base - Math.min(gaps, 99);
}

/** 相关度；越大越相关。**`undefined` 即不匹配**，调用方据此把它滤掉。空查询一律 0。 */
export function fileMatchScore(query: string, name: string, path: string): number | undefined {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === '') {
    return 0;
  }
  const lowerName = name.toLocaleLowerCase();
  const lowerPath = path.toLocaleLowerCase();
  if (lowerName === needle) {
    return 1000;
  }
  if (lowerName.startsWith(needle)) {
    return 900;
  }
  if (lowerName.includes(needle)) {
    return 800;
  }
  if (lowerPath.includes(needle)) {
    return 600;
  }
  return (
    gapScore(400, subsequenceGaps(needle, lowerName)) ??
    gapScore(200, subsequenceGaps(needle, lowerPath))
  );
}

/** 滤掉不匹配的，按相关度排好。空查询原样返回（全部保留、次序不变）。 */
export function rankFileMatches<T>(
  items: readonly T[],
  query: string,
  subjectOf: (item: T) => FileMatchSubject,
): T[] {
  if (query.trim() === '') {
    return [...items];
  }
  return items
    .flatMap((item, index) => {
      const subject = subjectOf(item);
      const score = fileMatchScore(query, subject.name, subject.path);
      return score === undefined ? [] : [{ item, index, score, length: subject.path.length }];
    })
    .sort(
      (left, right) =>
        right.score - left.score || left.length - right.length || left.index - right.index,
    )
    .map(({ item }) => item);
}
