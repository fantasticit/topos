/**
 * 文本摘录：核心自带的**唯一**一个预览提供方（design D9）。
 *
 * 它能留在核心里只有一个理由：**取前若干行不需要格式知识**。它不认识 Markdown 的
 * 标题、JSON 的字段、CSV 的表头——只按换行符切，切完原样交出去。一旦它开始认识
 * 其中任何一样，"核心不认识任何具体格式"当场作废，而那正是接缝存在的全部意义。
 *
 * 判定"是不是文本"用的是**媒体类型**而不是内容嗅探：嗅探要认识字节分布，
 * 那已经是格式知识了。
 */
import type { ArtifactPreview, PreviewInput, PreviewProvider } from './types.js';

/** 二十行。够看出这是什么，又不至于把一份日志灌满整个界面。 */
export const DEFAULT_EXCERPT_LINES = 20;

/** 两千字符。防的是"一行几兆"的日志——按行截断对它毫无作用。 */
export const DEFAULT_EXCERPT_CHARS = 2000;

/**
 * 以文本落盘、但媒体类型不以 `text/` 打头的那些。**逐个点名**，不按"看着像"放行：
 * `application/*` 里绝大多数是二进制，猜错的代价是把一份压缩包解成一屏乱码。
 */
const TEXTUAL_APPLICATION_TYPES: ReadonlySet<string> = new Set([
  'application/json',
  'application/x-ndjson',
  'application/yaml',
  'application/x-yaml',
  'application/xml',
  'application/sql',
  'application/javascript',
  'application/x-sh',
]);

/**
 * 是不是文本。
 *
 * `text/*` 一律算——包括本包压根没见过的子类型：那是媒体类型体系本身的承诺，
 * 逐个点名反而会把将来出现的文本类型挡在外面。`image/svg+xml` 虽是标记语言但**不算**：
 * 它是图像，摘它的源码没有意义。
 */
export function isTextualMediaType(mediaType: string): boolean {
  const normalized = mediaType.split(';')[0]?.trim().toLowerCase() ?? '';
  return normalized.startsWith('text/') || TEXTUAL_APPLICATION_TYPES.has(normalized);
}

export interface TextExcerptOptions {
  readonly maxLines?: number | undefined;
  readonly maxChars?: number | undefined;
}

function positive(value: number | undefined, fallback: number, label: string): number {
  if (value === undefined) {
    return fallback;
  }
  if (!Number.isInteger(value) || value <= 0) {
    // 缺省成"一行都不取"等于让一个配置错误表现成"这份产物没内容"。
    throw new TypeError(`${label} 必须是正整数，收到 ${String(value)}`);
  }
  return value;
}

/**
 * 取前若干行。
 *
 * 先按行截、再按字符截：只按行截挡不住"一行几兆"的日志，只按字符截会把最后一行
 * 切在半个字上。两道都要有。
 */
export function excerptText(text: string, maxLines: number, maxChars: number): string {
  const lines = text.split(/\r?\n/).slice(0, maxLines);
  return lines.join('\n').slice(0, maxChars);
}

/**
 * 装配一个文本摘录提供方。
 *
 * 解码用非严格模式：一份被误标成 `text/plain` 的二进制会得到替换字符，
 * 而不是让整次预览失败——预览失败换来的是一个更差的界面，不是更安全的界面。
 */
export function createTextExcerptProvider(options: TextExcerptOptions = {}): PreviewProvider {
  const maxLines = positive(options.maxLines, DEFAULT_EXCERPT_LINES, 'maxLines');
  const maxChars = positive(options.maxChars, DEFAULT_EXCERPT_CHARS, 'maxChars');
  const decoder = new TextDecoder('utf-8', { fatal: false });

  return Object.freeze({
    name: 'text-excerpt',
    supports: isTextualMediaType,
    async generate(input: PreviewInput): Promise<ArtifactPreview> {
      const excerpt = excerptText(decoder.decode(await input.read()), maxLines, maxChars);
      // 空文件不产出摘要：接缝会据此判降级，而空摘要与没摘要对界面本来就是一回事。
      return excerpt === '' ? {} : { excerpt };
    },
  });
}
