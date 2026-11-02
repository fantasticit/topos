import { deEncapsulateSync } from 'rtf-stream-parser';
import iconv from 'iconv-lite';

export const MAX_BODY_HTML = 512 * 1024;
function boundedHtml(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() && value.length <= MAX_BODY_HTML
    ? value
    : undefined;
}
/** Outlook 的 RTF 可能封装原始 HTML；普通 RTF 继续采用纯文本正文。 */
export function richBody(value: { notesHtml?: unknown; notesRtf?: unknown }): string | undefined {
  const html = boundedHtml(value.notesHtml);
  if (html) {
    return html;
  }
  if (typeof value.notesRtf !== 'string' || value.notesRtf.length > 2 * 1024 * 1024) {
    return undefined;
  }
  try {
    const result = deEncapsulateSync(Buffer.from(value.notesRtf, 'base64'), {
      mode: 'html',
      maxTokenSize: 2 * 1024 * 1024,
      decode: (bytes, encoding) => iconv.decode(bytes, encoding),
    });
    return boundedHtml(result.text);
  } catch {
    // 纯 RTF、损坏或不支持的编码均无法提供 HTML，已有 Body 仍可阅读。
    return undefined;
  }
}
