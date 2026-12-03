/**
 * 把快照里不属于获准站点的内嵌框架拿掉。
 *
 * 驱动给的快照会把各级内嵌框架的内容展开在 `- iframe [ref=…]:` 行之下（缩进更深，编号带
 * 框架前缀）。站点闸门只裁决了顶层页面，所以这里按框架逐个核对：只有与顶层页面同一个站点的
 * 框架，以及内联文档框架（它的站点就是所在文档的站点），内容才留下。其余一律整棵拿掉，原处
 * 留一行不带编号的占位——框架元素自己的编号也不给，因为点它等于点进框架里面。
 *
 * 判不出来的都按未获准处理：查不到地址、空白文档（它的站点取决于是谁把它导航过去的，从地址
 * 看不出来）、`data:` / `blob:` 等非网页地址。
 */
import { httpOriginOf } from './origin.js';
import { lineRefOf, roleOf } from './snapshot-text.js';

const FRAME_ROLE = 'iframe';
const INLINE_DOCUMENT_URL = 'about:srcdoc';

export interface FrameFilterResult {
  readonly text: string;
  /** 被拿掉的原始编号：未获准的框架元素自己，以及它里面的全部元素。 */
  readonly withheld: Set<string>;
}

/** 按内嵌框架元素的原始编号查它里面那份文档的地址。 */
export type FrameUrlLookup = (rawRef: string) => Promise<string | undefined>;

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function placeholder(indent: number, origin: string | null): string {
  const from = origin === null ? 'an unknown origin' : origin;
  return `${' '.repeat(indent)}- iframe: [content withheld: embedded frame from ${from} is not approved for this call]`;
}

async function frameOriginOf(
  line: string,
  lookup: FrameUrlLookup,
): Promise<{ inline: boolean; origin: string | null }> {
  const rawRef = lineRefOf(line);
  const url = rawRef === undefined ? undefined : await lookup(rawRef).catch(() => undefined);
  return { inline: url === INLINE_DOCUMENT_URL, origin: httpOriginOf(url ?? '') };
}

/**
 * `allowedOrigin` 是顶层页面的站点。能走到某个框架行，说明它外面的各级框架都已留下，所以内联
 * 文档框架可以直接沿用外层的结论。
 */
export async function withholdForeignFrames(
  text: string,
  allowedOrigin: string | null,
  lookup: FrameUrlLookup,
): Promise<FrameFilterResult> {
  const lines = text.split('\n');
  const kept: string[] = [];
  const withheld = new Set<string>();
  const withhold = (line: string) => {
    const rawRef = lineRefOf(line);
    if (rawRef !== undefined) {
      withheld.add(rawRef);
    }
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] as string;
    if (roleOf(line) !== FRAME_ROLE) {
      kept.push(line);
      continue;
    }
    const frame = await frameOriginOf(line, lookup);
    if (allowedOrigin !== null && (frame.inline || frame.origin === allowedOrigin)) {
      kept.push(line);
      continue;
    }
    const indent = indentOf(line);
    withhold(line);
    while (index + 1 < lines.length && indentOf(lines[index + 1] as string) > indent) {
      index += 1;
      withhold(lines[index] as string);
    }
    kept.push(placeholder(indent, frame.origin));
  }
  return { text: kept.join('\n'), withheld };
}
