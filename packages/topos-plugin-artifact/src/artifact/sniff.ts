/**
 * **字节自己说得清的那部分格式。**
 *
 * 与 `media.ts` 的后缀表是两件事，别把它们并成一件：后缀表读的是**调用方的声明**，
 * 这里读的是**内容的事实**。事实这一侧只收「魔数足够长、足够独特、不可能与正文撞车」
 * 的那几种——`artifact-write.ts` 那条「不猜调用方意图」的裁决在这里一个字没松：
 * 一份以 `\x89PNG\r\n\x1a\n` 开头的字节就是 PNG，这不是猜。
 *
 * ## 为什么文本一律不认
 *
 * Markdown、CSV、SVG、JSON 都没有魔数。靠开头几个字符去判是真的在猜，而猜错的代价
 * 不对称：把一份正文落成 `.svg` 之后，它既打不开、也没有任何一处说得出为什么。
 * 文本的格式仍然只由调用方给的名字决定。
 *
 * ## 容器格式给类型，不给扩展名
 *
 * `.docx`、`.pptx`、`.jar`、`.apk` 全是 ZIP，`.tar.gz` 外面是 gzip。认出容器之后把文件
 * 补成 `.zip` / `.gz` 是把一件对的事做成错的——**类型**说「这是个压缩包」不误导任何人，
 * **名字**说「这是个 zip 文件」会：用户双击打不开，而且手上再没有线索说明它其实是文档。
 * 因此这两条只填 `mediaType`，`extension` 留空。
 */

/** 认出来的格式。`extension` 缺席即「类型说得清，但不该据此改名字」。 */
export interface SniffedFormat {
  readonly mediaType: string;
  readonly extension?: string;
}

const IMAGE_MEDIA_TYPES: Readonly<Record<string, string>> = {
  apng: 'image/apng',
  avif: 'image/avif',
  bmp: 'image/bmp',
  gif: 'image/gif',
  ico: 'image/x-icon',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  webp: 'image/webp',
};

interface SignaturePart {
  readonly at: number;
  readonly bytes: readonly number[];
}

interface Signature {
  /** 全部对上才算命中。多段是为了 RIFF 这类「头四字节不够独特」的格式。 */
  readonly parts: readonly SignaturePart[];
  readonly format: SniffedFormat;
}

function ascii(text: string): readonly number[] {
  return [...text].map((char) => char.charCodeAt(0));
}

/**
 * 魔数表。**只列敢下断言的那几种**——漏认的代价是退回今天的行为（按名字定格式），
 * 误认的代价是给一份文件安上一个错的身份，两者不对称。
 *
 * 表里是**九条签名、七种格式**（GIF 与 PDF 各占两条：两代文件头）。
 */
const SIGNATURES: readonly Signature[] = [
  {
    parts: [{ at: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }],
    format: { mediaType: 'image/png', extension: 'png' },
  },
  {
    parts: [{ at: 0, bytes: [0xff, 0xd8, 0xff] }],
    // 后缀取 `jpg` 这一个写法：两种都对，摇摆只会让同一份东西在不同路径下叫不同名字。
    format: { mediaType: 'image/jpeg', extension: 'jpg' },
  },
  {
    parts: [{ at: 0, bytes: ascii('GIF87a') }],
    format: { mediaType: 'image/gif', extension: 'gif' },
  },
  {
    parts: [{ at: 0, bytes: ascii('GIF89a') }],
    format: { mediaType: 'image/gif', extension: 'gif' },
  },
  {
    // RIFF 容器：头四字节 wav / avi 也一样，第 8–11 字节才分得开。
    parts: [
      { at: 0, bytes: ascii('RIFF') },
      { at: 8, bytes: ascii('WEBP') },
    ],
    format: { mediaType: 'image/webp', extension: 'webp' },
  },
  /*
   * **PDF 要连版本号一起对上**（`%PDF-1.` / `%PDF-2.`），不是光看 `%PDF-`。
   *
   * 理由是这条签名**纯 ASCII**：`contents` 那一格收的是 UTF-8 文本，真正的二进制 PDF
   * 永远不可能从那条路进来，能命中的只有"一段正文碰巧以这几个字符开头"。多要两个字节
   * 就把那个巧合的窗口收窄到几乎不存在，而对真 PDF 一件都不漏——PDF 的头就是
   * `%PDF-<major>.<minor>`，现存只有 1.x 与 2.0 两代。
   */
  {
    parts: [{ at: 0, bytes: ascii('%PDF-1.') }],
    format: { mediaType: 'application/pdf', extension: 'pdf' },
  },
  {
    parts: [{ at: 0, bytes: ascii('%PDF-2.') }],
    format: { mediaType: 'application/pdf', extension: 'pdf' },
  },
  {
    parts: [{ at: 0, bytes: [0x50, 0x4b, 0x03, 0x04] }],
    format: { mediaType: 'application/zip' },
  },
  {
    parts: [{ at: 0, bytes: [0x1f, 0x8b] }],
    format: { mediaType: 'application/gzip' },
  },
];

function matches(content: Uint8Array, part: SignaturePart): boolean {
  if (content.byteLength < part.at + part.bytes.length) {
    return false;
  }
  return part.bytes.every((byte, index) => content[part.at + index] === byte);
}

/**
 * 按内容认格式。**认不出不是失败**——那只是说「这份东西的格式仍然只由名字说了算」。
 */
export function sniffFormat(content: Uint8Array): SniffedFormat | undefined {
  return SIGNATURES.find((signature) => signature.parts.every((part) => matches(content, part)))
    ?.format;
}

/**
 * 缩略图的媒体类型以内容签名为准，图片后缀只在内容无法判定时兜底。
 *
 * 这里故意不把后缀兜底并入 {@link sniffFormat}：产物落盘时不能靠后缀猜内容，
 * 但宿主已经生成的缩略图定位符可能没有完整元数据，展示时允许保守降级。
 */
export function sniffImageMediaType(content: Uint8Array, name?: string): string | undefined {
  const sniffed = sniffFormat(content)?.mediaType;
  if (sniffed?.startsWith('image/') === true) {
    return sniffed;
  }
  const leaf = name?.replaceAll('\\', '/').split('/').pop()?.toLowerCase() ?? '';
  const dot = leaf.lastIndexOf('.');
  return IMAGE_MEDIA_TYPES[dot <= 0 ? '' : leaf.slice(dot + 1)];
}
