import { base64ByteLengthOf, TEXT_PREVIEW_BYTE_LIMIT } from './file-preview-limits.js';

export interface RetrievedPayload {
  readonly name?: string;
  readonly mediaType: string;
  readonly bytes: string;
  /** 客户端根据宿主端口与短期预览凭据组装；宿主 RPC 不直接返回 URL。 */
  readonly htmlPreviewUrl?: string;
  readonly mediaPreviewUrl?: string;
  /** 预览转换失败；来源只返回状态，不把底层异常直接显示给用户。 */
  readonly previewFailed?: boolean;
}

export type PreviewMode =
  | 'html'
  | 'image'
  | 'markdown'
  | 'text'
  | 'pdf'
  | 'pptx'
  | 'sheet'
  | 'docx'
  | 'audio'
  | 'video'
  | 'degraded';

/**
 * OOXML 三种文档各自的媒体类型与预览档。三者都是 ZIP 容器，旧产物可能只登记成
 * `application/zip`，因此名字也参与判定（见 {@link previewModeOf}）。
 *
 * **CSV 不在这里**：它仍走文本档。文本档才有内嵌文件卡的逐行差异，改走表格会让
 * 改过的 CSV 失去「差异」页签。
 */
const OFFICE_MODES: Readonly<Record<string, { mediaType: string; mode: PreviewMode }>> = {
  pptx: {
    mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    mode: 'pptx',
  },
  xlsx: {
    mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    mode: 'sheet',
  },
  docx: {
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    mode: 'docx',
  },
};

function officeModeOf(normalized: string, name: string): PreviewMode | undefined {
  for (const [extension, entry] of Object.entries(OFFICE_MODES)) {
    if (normalized === entry.mediaType) {
      return entry.mode;
    }
    if (normalized === 'application/zip' && extensionOf(name) === extension) {
      return entry.mode;
    }
  }
  return undefined;
}

const TEXTUAL = new Set([
  'application/json',
  'application/x-ndjson',
  'application/yaml',
  'application/x-yaml',
  'application/xml',
  'application/sql',
  'application/javascript',
  'application/x-sh',
  'application/toml',
  'application/graphql',
  'application/wasm-text',
]);

const MARKDOWN_EXTENSIONS = new Set(['md', 'mdx', 'markdown', 'mdown', 'mkd']);

/**
 * 按扩展名认得出的图片。
 *
 * **它管的不只是"多一档预览"，更是"同一个文件两个时刻别长得不一样"**：内嵌文件卡折叠时
 * 手上没有内容、媒体类型是空串，缺了这张表，一张 `page-99.png` 先画成问号图标，点开取回
 * 内容才变成图片，收起来也回不去。名字是这件产物一开始就有的事实，图标该按它决定。
 *
 * 与文本那几档同一条规矩：**只在媒体类型说不出话时才用**（见 {@link previewModeOf} 末尾）。
 */
const IMAGE_EXTENSIONS = new Set([
  'apng',
  'avif',
  'bmp',
  'gif',
  'ico',
  'jpeg',
  'jpg',
  'png',
  'svg',
  'webp',
]);

/** 扩展名对应的图片媒体类型：取回的内容自称 `application/octet-stream` 时拿它兜底。 */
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

const MEDIA_FILE_TYPES: Readonly<Record<string, string>> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  oga: 'audio/ogg',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
};

export function mediaFileTypeOf(mediaType: string, name: string): string {
  const normalized = mediaType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (normalized.startsWith('audio/') || normalized.startsWith('video/')) {
    return normalized;
  }
  return MEDIA_FILE_TYPES[extensionOf(name)] ?? normalized;
}

/**
 * 按后缀认得出的纯文本。**只在媒体类型说不出话时才用**（见 {@link previewModeOf} 末尾）。
 *
 * 这张表要与文件 owner 收录时那张媒体类型表对得上：那边判成
 * `text/*` 的后缀，这边漏一个，屏幕上就是**同一个文件在两个时刻长得不一样**——内嵌
 * 文件卡折叠时手上没有内容、媒体类型是空串，一份 `run.log` 的图标先画成虚线问号，
 * 点开取回内容才变成文本，收起来又变回去。
 */
const TEXT_EXTENSIONS = new Set([
  'astro',
  'bash',
  'c',
  'cc',
  'cfg',
  'clj',
  'cljs',
  'conf',
  'cpp',
  'cs',
  'css',
  'csv',
  'dart',
  'diff',
  'editorconfig',
  'env',
  'erl',
  'ex',
  'exs',
  'fish',
  'fs',
  'fsx',
  'go',
  'gradle',
  'graphql',
  'groovy',
  'h',
  'hpp',
  'hs',
  'htm',
  'html',
  'ini',
  'java',
  'js',
  'json',
  'json5',
  'jsonc',
  'jsonl',
  'jsx',
  'kt',
  'kts',
  'less',
  'log',
  'lua',
  'm',
  'make',
  'mjs',
  'ml',
  'mli',
  'ndjson',
  'php',
  'pl',
  'properties',
  'ps1',
  'py',
  'r',
  'rb',
  'rs',
  'sass',
  'scala',
  'scss',
  'sh',
  'sql',
  'svelte',
  'swift',
  'toml',
  'ts',
  'tsv',
  'tsx',
  'txt',
  'vue',
  'xml',
  'yaml',
  'yml',
  'zsh',
]);

const TEXT_FILENAMES = new Set([
  'cmakelists.txt',
  'dockerfile',
  'gemfile',
  'makefile',
  'procfile',
  'rakefile',
]);

/** 名字最后一段的扩展名，小写、不含点；没有即空串。 */
export function extensionOf(name: string): string {
  const leaf = name.replaceAll('\\', '/').split('/').pop()?.toLowerCase() ?? '';
  const dot = leaf.lastIndexOf('.');
  return dot <= 0 ? '' : leaf.slice(dot + 1);
}

function filenameModeOf(name: string): PreviewMode | undefined {
  const leaf = name.replaceAll('\\', '/').split('/').pop()?.toLowerCase() ?? '';
  const extension = extensionOf(leaf);
  if (extension === 'html' || extension === 'htm') {
    return 'html';
  }
  if (MARKDOWN_EXTENSIONS.has(extension)) {
    return 'markdown';
  }
  if (IMAGE_EXTENSIONS.has(extension)) {
    return 'image';
  }
  const mediaType = MEDIA_FILE_TYPES[extension];
  if (mediaType?.startsWith('audio/')) {
    return 'audio';
  }
  if (mediaType?.startsWith('video/')) {
    return 'video';
  }
  const office = OFFICE_MODES[extension];
  if (office !== undefined) {
    return office.mode;
  }
  return TEXT_EXTENSIONS.has(extension) || TEXT_FILENAMES.has(leaf) ? 'text' : undefined;
}

const BINARY_EXTENSIONS = new Set([
  'bin',
  'dmg',
  'exe',
  'gz',
  'jar',
  'pdf',
  'tar',
  'woff',
  'woff2',
  'zip',
]);

/** 只对类型未知的文件探测有限的头部；明确二进制类型仍以媒体类型为准。 */
function likelyTextOf(name: string, base64: string): boolean {
  if (BINARY_EXTENSIONS.has(extensionOf(name))) {
    return false;
  }
  try {
    const headLength = Math.floor(TEXT_PREVIEW_BYTE_LIMIT / 3) * 4;
    const partial = base64ByteLengthOf(base64) > TEXT_PREVIEW_BYTE_LIMIT;
    const head = bytesFromBase64(partial ? base64.slice(0, headLength) : base64);
    if (head[0] === 0x50 && head[1] === 0x4b) {
      return false;
    }
    let encoding = 'utf-8';
    if (head[0] === 0xff && head[1] === 0xfe) {
      encoding = 'utf-16le';
    } else if (head[0] === 0xfe && head[1] === 0xff) {
      encoding = 'utf-16be';
    }
    const decoded = new TextDecoder(encoding, { fatal: true }).decode(head, { stream: partial });
    return [...decoded].every((character) => {
      const code = character.charCodeAt(0);
      return code >= 32 || code === 9 || code === 10 || code === 13;
    });
  } catch {
    return false;
  }
}

function mediaPreviewModeOf(normalized: string): 'image' | 'audio' | 'video' | undefined {
  if (normalized.startsWith('image/')) {
    return 'image';
  }
  if (normalized.startsWith('audio/')) {
    return 'audio';
  }
  if (normalized.startsWith('video/')) {
    return 'video';
  }
  return undefined;
}

export function previewModeOf(mediaType: string, name: string = '', bytes?: string): PreviewMode {
  const normalized = mediaType.split(';')[0]?.trim().toLowerCase() ?? '';
  const mediaMode = mediaPreviewModeOf(normalized);
  if (mediaMode !== undefined) {
    return mediaMode;
  }
  if (normalized === 'application/pdf') {
    return 'pdf';
  }
  /*
   * 已落库的 OOXML 可能被 ZIP 魔数登记为 `application/zip`。OOXML 本来就是 ZIP 容器，
   * 因此只有容器类型与对应名字同时成立时才兼容；普通 ZIP 与其它伪装后缀仍降级。
   */
  const office = officeModeOf(normalized, name);
  if (office !== undefined) {
    return office;
  }
  if (normalized === 'text/markdown' || normalized === 'text/x-markdown') {
    return 'markdown';
  }
  if (
    normalized === 'text/html' ||
    normalized === 'application/xhtml+xml' ||
    (normalized === 'text/plain' && filenameModeOf(name) === 'html')
  ) {
    return 'html';
  }
  if (normalized.startsWith('text/') || TEXTUAL.has(normalized)) {
    return 'text';
  }
  if (normalized !== '' && normalized !== 'application/octet-stream') {
    return 'degraded';
  }
  return (
    filenameModeOf(name) ?? (bytes !== undefined && likelyTextOf(name, bytes) ? 'text' : 'degraded')
  );
}

export function decodePreviewText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

export function bytesFromBase64(value: string): Uint8Array {
  const binary = globalThis.atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/**
 * 画这张图该用哪个媒体类型。
 *
 * 取回的内容有时自称 `application/octet-stream`（对象库认不出来那一档）。预览正文把
 * 媒体类型直接拼进 `data:` URL，照抄这个自称会得到一张**永远画不出来的图**——而文件名
 * 明明已经说了它是什么。因此：内容自己说得清就听它的，说不清才按扩展名兜底；两边都
 * 说不清时交回原值，由调用方按降级档处理。
 */
export function imageMediaTypeOf(mediaType: string, name: string): string {
  const normalized = mediaType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (normalized.startsWith('image/')) {
    return mediaType;
  }
  return IMAGE_MEDIA_TYPES[extensionOf(name)] ?? mediaType;
}
