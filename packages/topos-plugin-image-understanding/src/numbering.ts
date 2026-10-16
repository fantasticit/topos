/**
 * 多张图一次看完时，问法与拆法必须是**同一份约定**：问的时候让模型每张以「【图 k】」
 * 起头，拆的时候按同一个记号切回去。两处各写一份，改了一边另一边就静默失配。
 */

/** 回答里每张图的起头记号。 */
function marker(index: number): string {
  return `【图 ${String(index)}】`;
}

const MARKER_PATTERN = /【图\s*(\d+)】/gu;

/**
 * 多图时发给识图模型的问题。`composed` 为真即这些图已拼成一张联系表（序号压在每格
 * 左上角）；为假即各张按顺序分开附上。
 */
export function numberedQuestion(
  count: number,
  composed: boolean,
  question: string | undefined,
): string {
  const layout = composed
    ? `这张图由 ${String(count)} 张图拼成，每张左上角的黑底数字是它的序号（1–${String(count)}）。`
    : `下面依次附上 ${String(count)} 张图，按出现顺序编号 1–${String(count)}。`;
  const ask = question ?? '描述每张图的内容；图里有文字的，把文字原样列出来。';
  return (
    `${layout}${ask}\n` +
    `逐张回答，按序号从 1 到 ${String(count)}，每张单独起一行以「${marker(1)}」这样的记号开头。`
  );
}

/**
 * 按记号把回答切回每张图。记号缺、重复或乱序即 `undefined`——切错比不切更糟，
 * 调用方此时原样返回整段回答。
 */
export function splitNumbered(answer: string, count: number): readonly string[] | undefined {
  const hits = [...answer.matchAll(MARKER_PATTERN)];
  const indices = hits.map((hit) => Number(hit[1]));
  if (indices.length !== count || indices.some((value, at) => value !== at + 1)) {
    return undefined;
  }
  return hits.map((hit, at) => {
    const start = (hit.index ?? 0) + hit[0].length;
    const end = hits[at + 1]?.index ?? answer.length;
    return answer.slice(start, end).trim();
  });
}
