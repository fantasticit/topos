import { Fragment, Slice, type ResolvedPos } from '@tiptap/pm/model';

/**
 * 段与段之间用**一个**换行接起来。
 *
 * 本仓这几个编辑器（输入框、扩展能力源码面、提示词格）都按「一行一段、空行留一个空段落」
 * 进出，所以取文本与复制出去时也必须按单个换行合段。tiptap 的缺省是 `\n\n`，
 * 与它们自己的拆法不互逆。
 */
export const PLAIN_TEXT_BLOCK_SEPARATOR = '\n';

/**
 * 把粘进来的纯文本按**单个**换行拆成段落，空行保留成一个空段落。
 *
 * ## 为什么不能用 ProseMirror 自带的那份
 *
 * 它是 `text.split(/(?:\r\n?|\n)+/)`——**`+` 量词把连续换行折成一次分割**。于是
 * 「段落之间空一行」这种最常见的写法，一粘进来空行就没了；再与 `\n` 的合段规则一配，
 * 交出去的是段落结构被抹平的另一段正文，而屏幕上与回调值同步变化，看不出哪里丢了东西。
 *
 * 扩展能力源码那一处后果最重：那上面的 YAML 头、缩进、空行都是正文的一部分，
 * 被吞掉的结构会**落盘**。
 *
 * ## 两处取舍
 *
 * - `\r\n` 与单个 `\r` 归一成 `\n`（与 ProseMirror 自身一致）。
 * - 插入点的 marks 不继承（缺省那条路会用 `$context.marks()`）：光标停在加粗态时粘进来
 *   的纯文本不跟着加粗。取文本不带 marks，所以交出去的字节不受影响。
 *
 * `Slice` 的 `openStart` / `openEnd` 给多少都一样——ProseMirror 拿到之后会用
 * `Slice.maxOpen(normalizeSiblings(...))` 自己重算（`prosemirror-view` 的
 * `parseFromClipboard`）。写成 `maxOpen` 只是照实表达意图。
 */
export function plainTextClipboardParser(text: string, $context: ResolvedPos): Slice {
  const { schema } = $context.doc.type;
  const paragraph = schema.nodes.paragraph;
  if (paragraph === undefined) {
    throw new Error('编辑器未装配段落节点。');
  }
  const blocks = text
    .split(/\r\n?|\n/)
    .map((line) => paragraph.create(null, line === '' ? null : schema.text(line)));
  return Slice.maxOpen(Fragment.fromArray(blocks));
}

/**
 * 装到 `useEditor` 上的那两格：粘进来怎么拆、复制出去怎么合。
 *
 * **两端一起给**，因为它们是同一条接缝的两端；只装一端时损耗不会消失，只会换个方向
 * ——这是实测出来的，不是推演。
 */
export const plainTextClipboard = {
  editorProps: { clipboardTextParser: plainTextClipboardParser },
  coreExtensionOptions: {
    clipboardTextSerializer: { blockSeparator: PLAIN_TEXT_BLOCK_SEPARATOR },
  },
} as const;
