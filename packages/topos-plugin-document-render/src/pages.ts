/**
 * `pages` 入参的解析：`"1,3-5"` → `[1, 3, 4, 5]`。
 *
 * 认不出就答 `undefined`，由工具那一层说清合法写法；不猜。区间展开前先查长度，
 * 一个 `"1-1000000"` 不该先展开成百万项再被拒。
 */
export function parsePages(
  text: string,
  limit: number,
): readonly number[] | 'too-many' | undefined {
  const pages = new Set<number>();
  for (const raw of text.split(',')) {
    const part = raw.trim();
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/u.exec(part);
    if (match === null) {
      return undefined;
    }
    const from = Number(match[1]);
    const to = match[2] === undefined ? from : Number(match[2]);
    if (from < 1 || to < from) {
      return undefined;
    }
    if (to - from + 1 > limit) {
      return 'too-many';
    }
    for (let page = from; page <= to; page += 1) {
      pages.add(page);
    }
    if (pages.size > limit) {
      return 'too-many';
    }
  }
  return [...pages].sort((left, right) => left - right);
}
