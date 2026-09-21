/**
 * **纯文本族的那一步**：整份 base64 载荷 → 屏幕上的一段字。
 *
 * `.txt` / `.log` / `.csv` / `.json` / `.yaml` / `.xml` 以及所有按代码高亮的后缀，
 * 走的是同一条路径——渲染细节（等宽还是 Markdown、高亮成哪种语言）在它之后才分岔。
 * **不为每个后缀写一个分支**：那样的表迟早只更新一半。
 *
 * 这里守三件事，每一件都有一个「安静地坏掉」的形态：
 *
 *  1. **上限**。产物的字节是整份 base64 传到界面的（宿主的 `library.retrieve` 不设限），
 *     而解码是一个逐字节的 JS 循环。一份几百 MB 的 `.log` 会把 webview 卡死，**而卡死
 *     不报错**。所以先按 base64 的长度算出有多少字节，超限的部分**连 `atob` 都不做**
 *     ——拉回来之后再截等于那一趟已经走完了，代价一分没省。
 *  2. **编码**。`.txt` 不一定是 UTF-8：中文 Windows 上 `cmd` 的重定向写出来的是 GBK，
 *     Windows PowerShell 5.1 的 `>` 写出来的是带 BOM 的 UTF-16LE。
 *  3. **空**。解出来只有空白时必须说得出「这份东西是空的」，否则 Markdown 那条渲染路
 *     会把空围栏整个丢掉（`remarkDropEmptyCode`），屏幕上一个字都没有——**与「打不开」
 *     长得一模一样**，而用户没有任何办法分辨。
 */
import { bytesFromBase64 } from './library-preview.js';

/**
 * 一次最多解多少字节。
 *
 * 512 KiB 是按这一屏真正读得完的量取的：一份 512 KiB 的日志是五六千行，已经比人在
 * 预览栏里会滚的量大一个量级；而它在解码那个逐字节循环里是毫秒级。再往上加买不到
 * 任何屏幕上看得见的东西，只会把卡顿的门槛往后挪。
 *
 * **超出的部分不是丢了**：调用方拿得到少了多少字节，界面照此说明并指向下载。
 */
export const TEXT_PREVIEW_BYTE_LIMIT = 512 * 1024;

/**
 * 文本预览的三种结局。**「空」与「解不出来」各自成一档，不塌进「有内容但是空串」**
 * ——那三件事在屏幕上要说的是三句不同的话。
 */
export type TextPreview =
  | { readonly state: 'ready'; readonly text: string; readonly omittedBytes: number }
  | { readonly state: 'empty' }
  | { readonly state: 'undecodable' };

/** base64 每 4 个字符编 3 个字节，末尾的每个 `=` 抵掉一个。 */
export function base64ByteLengthOf(value: string): number {
  if (value === '') {
    return 0;
  }
  let padding = 0;
  if (value.endsWith('==')) {
    padding = 2;
  } else if (value.endsWith('=')) {
    padding = 1;
  }
  return Math.max(0, Math.floor(value.length / 4) * 3 - padding);
}

/**
 * BOM 说了算的那两种。
 *
 * **只认 BOM，不猜**。没有 BOM 又不是合法 UTF-8 时（GBK、Big5、Latin-1……）这里一律
 * 交白卷，由调用方明确降级——因为**猜错产生的是看起来像正文的错字**：拿 GB18030 去解
 * 一份西欧文本不会失败，它会给出一屏煞有介事的汉字，而用户没有任何办法分辨那不是原文。
 * 一句「这份文件不是 UTF-8 编码」比一屏假正文诚实得多。
 */
const BOM_ENCODINGS: readonly (readonly [number, number, string])[] = [
  [0xff, 0xfe, 'utf-16le'],
  [0xfe, 0xff, 'utf-16be'],
];

function encodingOf(bytes: Uint8Array): string {
  const found = BOM_ENCODINGS.find(([first, second]) => bytes[0] === first && bytes[1] === second);
  return found?.[2] ?? 'utf-8';
}

/**
 * 严格解码：这份字节要么真是这种编码，要么交白卷。
 *
 * **`fatal: true` 是判据本身**——宽松解码（`decodePreviewText` 那一档）把非法字节换成
 * `U+FFFD` 照样返回一个字符串，于是"解成功了"与"解成了一屏问号"在代码里分不开。
 *
 * **截断那一档必须开 `stream`**：上限切在多字节字符中间是常态（三字节的汉字尤其），
 * 不开的话尾巴上那半个字会被判成非法序列，整份文件因此降级成"不是 UTF-8"——一份完全
 * 正常的中文日志，只因为大到要截断就再也打不开了。开了它，尾巴上不完整的那一截被留在
 * 解码器的缓冲里、随解码器一起丢掉，正文一个字不差。
 *
 * 构造也包在 `try` 里：`utf-16be` 要 ICU 才认得，认不出时构造函数直接抛。
 */
function strictTextOf(bytes: Uint8Array, partial: boolean): string | undefined {
  try {
    return new TextDecoder(encodingOf(bytes), { fatal: true }).decode(bytes, { stream: partial });
  } catch {
    return undefined;
  }
}

export function textPreviewOf(base64: string): TextPreview {
  const totalBytes = base64ByteLengthOf(base64);
  const truncated = totalBytes > TEXT_PREVIEW_BYTE_LIMIT;
  // 切在 4 字符（= 3 字节）的整边界上：这样截出来的仍是一份合法 base64，不必补位。
  const head = truncated ? base64.slice(0, Math.floor(TEXT_PREVIEW_BYTE_LIMIT / 3) * 4) : base64;
  const bytes = bytesFromBase64(head);
  const text = strictTextOf(bytes, truncated);
  if (text === undefined) {
    return { state: 'undecodable' };
  }
  /*
   * 截断过的文件不报"空"：前 512 KiB 恰好全是空白时，它仍然是一份有内容的大文件，
   * 说它是空的就是把一件真实存在的东西说成不存在。
   */
  if (!truncated && text.trim() === '') {
    return { state: 'empty' };
  }
  return { state: 'ready', text, omittedBytes: totalBytes - bytes.length };
}
