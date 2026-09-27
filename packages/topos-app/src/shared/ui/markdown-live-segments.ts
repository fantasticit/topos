/**
 * 流式正文的分段：**已经写完的部分切成不再变的段，只有尾段随增量变**。
 *
 * Streamdown 每拿到一份新文本，都要把它整段重新切块、重新协调。流式中正文每来一个
 * 增量就换一份新文本，于是每个增量的代价与**正文总长**成正比：实测一段 40k 字符的
 * 思考每个增量重渲 66ms。模型的思考流陷入循环时正文只长不停，页面就此卡死。
 *
 * 切成段之后，前面各段的文本不再变，Streamdown 的 memo 把它们整段跳过；每个增量
 * 只重新解析尾段，代价与总长无关。
 *
 * **边界必须稳定**：一个边界是否成立，只取决于它之前的文本与它之后**已经写完**的
 * 那一行。正文变长时已经切好的段一个字节都不变——变了的话 memo 永不命中，切了等于没切。
 *
 * 只在"空行之后、下一行顶格"处切，并且不在围栏代码块里切：
 *
 *  - 空行是 Markdown 的块边界；
 *  - 下一行带缩进的话，它是上一项的续行，切开会被解析成一个代码块；
 *  - 下一行是列表项的话，切开会把一个松散列表拆成两个紧凑列表（间距变了）；
 *  - 下一行是脚注或引用式链接的定义的话，切开后前一段里的引用找不到它；
 *  - 围栏里的空行不是边界，切开会让两段各得半个代码块。
 *
 * **仍有差异，只在流式期间**：引用与定义隔着好几段时（定义写在文末），流式中那几段的
 * 引用原样显示，定稿整份渲染时恢复。HTML 块内部含空行时同理。
 */

/** 一段至少攒这么多字符才切。尾段因此大致在这个量级：2k 字符的解析实测 6ms。 */
export const LIVE_SEGMENT_CHARS = 2_000;

/** 列表项（`-` / `*` / `+` / `1.` / `1)`）或脚注、引用式链接的定义（`[x]:`）。 */
const CONTINUES_BLOCK = /^(?:[*+-]|\d{1,9}[.)])(?:\s|$)|^\[[^\]]+\]:/;

/** 围栏的开头：至多三格缩进，三个以上的反引号或波浪线。 */
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

interface Fence {
  readonly marker: string;
  readonly length: number;
}

/** 这一行过后是否还在围栏里。 */
function fenceAfter(line: string, open: Fence | undefined): Fence | undefined {
  const match = FENCE.exec(line);
  const run = match?.[1];
  if (run === undefined) {
    return open;
  }
  if (open === undefined) {
    return { marker: run.charAt(0), length: run.length };
  }
  const closes =
    run.charAt(0) === open.marker &&
    run.length >= open.length &&
    line.slice((match?.index ?? 0) + (match?.[0].length ?? 0)).trim() === '';
  return closes ? undefined : open;
}

/**
 * `at` 起的那一行能不能另起一段。**那一行没写完就先不切**：它是不是列表项、是不是定义，
 * 要看到行尾才说得准，而边界一旦定下就不许再变。
 */
function opensNewBlock(text: string, at: number): boolean {
  const end = text.indexOf('\n', at);
  if (end === -1) {
    return false;
  }
  const line = text.slice(at, end);
  return line !== '' && !/^\s/.test(line) && !CONTINUES_BLOCK.test(line);
}

export function liveSegmentsOf(text: string): readonly string[] {
  const segments: string[] = [];
  let start = 0;
  let fence: Fence | undefined;
  let lineStart = 0;
  for (;;) {
    const newline = text.indexOf('\n', lineStart);
    if (newline === -1) {
      break;
    }
    const line = text.slice(lineStart, newline);
    fence = fenceAfter(line, fence);
    const next = newline + 1;
    const boundary =
      fence === undefined &&
      line.trim() === '' &&
      next - start >= LIVE_SEGMENT_CHARS &&
      opensNewBlock(text, next);
    if (boundary) {
      segments.push(text.slice(start, next));
      start = next;
    }
    lineStart = next;
  }
  segments.push(text.slice(start));
  return segments;
}
