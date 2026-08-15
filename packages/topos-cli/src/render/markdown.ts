/**
 * 助手正文的轻量 Markdown → 终端样式。
 *
 * 不做完整 CommonMark：终端里真正影响可读性的是粗体、行内代码、标题。
 * 流式输出时标记常常半截（`**文件` 还没闭上），半截的 MUST 原样留下，
 * 不许把后面整段吞进"未闭合的粗体"。
 */
export type MdSpan =
  | { readonly kind: 'plain'; readonly text: string }
  | { readonly kind: 'bold'; readonly text: string }
  | { readonly kind: 'code'; readonly text: string };

/**
 * 把一行 Markdown 拆成带样式的片段。
 *
 * 标题整行当粗体；未配对的 `**` / `` ` `` 留在 plain 里。
 */
export function parseMarkdownLine(line: string): readonly MdSpan[] {
  const heading = /^(#{1,6})\s+(.*)$/u.exec(line);
  if (heading !== null) {
    const body = heading[2] ?? '';
    return body === '' ? [{ kind: 'plain', text: line }] : [{ kind: 'bold', text: body }];
  }

  const spans: MdSpan[] = [];
  let cursor = 0;
  const inline = /(`+)([^`]*?)\1|\*\*([^*]+)\*\*|__([^_]+)__/gu;
  for (const match of line.matchAll(inline)) {
    const index = match.index ?? 0;
    if (index > cursor) {
      spans.push({ kind: 'plain', text: line.slice(cursor, index) });
    }
    if (match[2] !== undefined) {
      spans.push({ kind: 'code', text: match[2] });
    } else {
      const bold = match[3] ?? match[4] ?? '';
      spans.push({ kind: 'bold', text: bold });
    }
    cursor = index + match[0].length;
  }
  if (cursor < line.length) {
    spans.push({ kind: 'plain', text: line.slice(cursor) });
  }
  return spans.length === 0 ? [{ kind: 'plain', text: line }] : spans;
}

/** 去掉标记后的纯文本——给断言"内容还在、星号没了"用。 */
export function markdownPlainText(text: string): string {
  return text
    .split('\n')
    .map((line) =>
      parseMarkdownLine(line)
        .map((span) => span.text)
        .join(''),
    )
    .join('\n');
}
