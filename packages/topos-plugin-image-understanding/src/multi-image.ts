/**
 * 多张图怎么放进一次请求，以及回答怎么拆回。
 *
 * **缺省把原图按顺序作为多个分片放进同一次请求**：识图模型看到的是每张图的原始像素，
 * 不因拼表缩小而丢细节。只有原图合计超过一次请求的字节预算时，才退回拼一张带序号的
 * 联系表（`contact-sheet.ts`，每格缩到 1024 以内）；拼不了（有 PNG / JPEG 之外的格式、
 * 或单张像素超限）就拒绝。两条路都有总量上限：分片不超预算，联系表本身也不超预算。
 */
import { composeContactSheet } from './contact-sheet.js';
import { numberedQuestion, splitNumbered } from './numbering.js';
import type { ImageBytes, ImageDescribeInput } from './types.js';

/** 一次请求里原图分片的缺省总字节预算。 */
export const DEFAULT_MULTI_IMAGE_BUDGET_BYTES = 20 * 1024 * 1024;

function total(images: readonly ImageBytes[]): number {
  return images.reduce((sum, one) => sum + one.bytes.byteLength, 0);
}

/**
 * 多张图的那一次请求。超预算且拼不出联系表即 `undefined`（调用方拒绝，一个字节都不发）。
 */
export function numberedCall(
  images: readonly ImageBytes[],
  question: string | undefined,
  budgetBytes: number,
): ImageDescribeInput | undefined {
  if (total(images) <= budgetBytes) {
    return { images, question: numberedQuestion(images.length, false, question) };
  }
  const sheet = composeContactSheet(images);
  if (sheet === undefined || sheet.bytes.byteLength > budgetBytes) {
    return undefined;
  }
  return { images: [sheet], question: numberedQuestion(images.length, true, question) };
}

/** 合计字节数，拼进拒绝文案。 */
export function totalBytes(images: readonly ImageBytes[]): number {
  return total(images);
}

/** 回答按序号拆回每张图；拆不开就带上序号对照原样返回。 */
export function numberedOutput(answer: string, paths: readonly string[]): string {
  const parts = splitNumbered(answer, paths.length);
  if (parts === undefined) {
    const legend = paths.map((one, index) => `${String(index + 1)} = ${one}`).join('；');
    return `序号对应：${legend}。\n\n${answer}`;
  }
  return parts
    .map((part, index) => `【图 ${String(index + 1)}】${paths[index] ?? ''}\n${part}`)
    .join('\n\n');
}
