/** 唯一的字节对齐和有界页实现；使用分发层同一份正文预算。 */
import type { BlobLocator, ToolContext, ToolResult } from '@topos/core';
import { fitsToolOutput, truncatedHeadOf } from '@topos/core/extension';

/** 还有后续时的提示前缀，后面紧跟续读起点。**导出**是为了让调用方与用例认它而不是认文案。 */
export const BLOB_MORE_NOTE = '还有后续内容，续读请把 offset 设为';

/** 已经读到末尾时的提示。与上面那句互斥出现。 */
export const BLOB_END_NOTE = '已到内容末尾，没有后续。';

/** UTF-8 续字节（10xxxxxx）：落在这里说明位置切在一个字符中间。 */
function isContinuation(byte: number): boolean {
  return (byte & 0xc0) === 0x80;
}

/** 从 `index` 向后找到最近的字符起点（越过全部续字节）。 */
function forwardBoundary(bytes: Uint8Array, index: number): number {
  let cursor = index;
  while (cursor < bytes.length && isContinuation(bytes[cursor] ?? 0)) {
    cursor += 1;
  }
  return cursor;
}

/** 从 `index` 向前退到最近的字符起点。 */
function backwardBoundary(bytes: Uint8Array, index: number): number {
  let cursor = index;
  while (cursor > 0 && cursor < bytes.length && isContinuation(bytes[cursor] ?? 0)) {
    cursor -= 1;
  }
  return cursor;
}

interface ByteRange {
  readonly from: number;
  readonly to: number;
}

/**
 * 把请求的字节区间对齐到字符边界。
 *
 * 按字节切是因为**记进日志的大小就是字节数**：换成字符口径，模型拿着「共 600 字节」
 * 去请求偏移，两套坐标当场对不上。代价是范围可能切在多字节字符中间，于是这里
 * 两头都向内收——直接解码半个字符只会在预览里塞进替换字符，模型看到的是坏字。
 *
 * **但收缩不得收成空的**：起点在字符中间、长度又不足一个字符时，返回零字节会让
 * 按「上次报的续读起点」循环取回的模型原地打转，永远读不完。所以至少给出起点处
 * 那一个完整字符，并如实报告实际返回的区间。
 */
function alignToChars(bytes: Uint8Array, from: number, to: number): ByteRange {
  const start = forwardBoundary(bytes, from);
  if (start >= bytes.length) {
    return { from: bytes.length, to: bytes.length };
  }
  const oneChar = forwardBoundary(bytes, start + 1);
  return { from: start, to: Math.max(backwardBoundary(bytes, to), oneChar) };
}

/**
 * 说明行放在**正文最前面**。
 *
 * 与 `Bash` 把退出码放第一行同理：截断从尾部下刀，放在末尾的说明会被截掉，
 * 而模型恰恰要靠这一行知道自己看到的是多大一片、还要不要接着读。
 */
function headerOf(locator: BlobLocator, total: number, range: ByteRange): string {
  const tail = range.to < total ? `${BLOB_MORE_NOTE} ${range.to}。` : BLOB_END_NOTE;
  return `[定位符 ${locator}：完整内容共 ${total} 字节；本次返回字节区间 [${range.from}, ${range.to})，共 ${range.to - range.from} 字节。${tail}]`;
}

type PageResult =
  | { readonly kind: 'page'; readonly result: ToolResult }
  | { readonly kind: 'out-of-range'; readonly total: number }
  | { readonly kind: 'budget-exceeded' };

async function contentOf(
  locator: string,
  from: number,
  length: number | undefined,
  context: ToolContext,
  maxCodeUnits: number | undefined,
) {
  const configuredMax = maxCodeUnits === undefined ? Infinity : Math.max(4, maxCodeUnits * 4 + 4);
  const maxBytes = Math.min(configuredMax, length === undefined ? Infinity : length + 4);
  if (context.blobs.getRange !== undefined && Number.isFinite(maxBytes)) {
    const page = await context.blobs.getRange(locator, from, maxBytes);
    return { content: page.bytes, total: page.totalBytes, base: from };
  }
  const content = await context.blobs.get(locator);
  return { content, total: content.byteLength, base: 0 };
}

export async function readBlobPage(
  locator: string,
  from: number,
  length: number | undefined,
  context: ToolContext,
  outputLimit: number | undefined,
): Promise<PageResult> {
  const budget =
    context.outputBudget ?? (outputLimit === undefined ? undefined : { maxCodeUnits: outputLimit });
  const { content, total, base } = await contentOf(
    locator,
    from,
    length,
    context,
    budget?.maxCodeUnits,
  );
  if (from > total) {
    return { kind: 'out-of-range', total };
  }
  const requestedTo = length === undefined ? total : Math.min(from + length, total);
  const safeEnd = base + content.length < total ? Math.max(0, content.length - 4) : content.length;
  const range = alignToChars(content, from - base, Math.min(requestedTo - base, safeEnd));
  const text = new TextDecoder().decode(content.subarray(range.from, range.to));
  const actualFrom = base + range.from;
  const page = boundedPage(locator, total, actualFrom, text, budget);
  if (page === undefined) {
    return { kind: 'budget-exceeded' };
  }
  return {
    kind: 'page',
    result: {
      ok: true,
      output: page.output,
      locator,
      bytes: total,
      truncated: actualFrom > 0 || page.to < total,
    },
  };
}

/** 页头的续读坐标必须和实际入窗正文一致，不能生成页头后再截掉正文。 */
function boundedPage(
  locator: string,
  total: number,
  from: number,
  text: string,
  budget: ToolContext['outputBudget'],
): { readonly output: string; readonly to: number } | undefined {
  const firstWidth = (text.codePointAt(0) ?? 0) > 0xffff ? 2 : 1;
  let low = text.length === 0 ? 0 : firstWidth;
  let high = text.length;
  let selected: { output: string; to: number } | undefined;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const body = truncatedHeadOf(text, middle);
    const to = from + new TextEncoder().encode(body).byteLength;
    const output = `${headerOf(locator, total, { from, to })}\n${body}`;
    if (fitsToolOutput(output, budget) && (body !== '' || text === '')) {
      selected = { output, to };
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return selected;
}
