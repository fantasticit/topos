/**
 * 媒体类型与粗分类的推断。
 *
 * **这里没有白名单。** 后缀表只回答「这份东西大概是什么」，**不回答「它算不算产物」**
 * ——后者由收录方式决定（约定输出目录 / 显式发布），与后缀无关。两件事一旦混在一起，
 * 一个后缀不常见的交付物就会被静默丢掉，而漏收比误收更难被发现（没人会去找一个
 * 从未出现过的东西）。因此认不出的后缀一律落到 `application/octet-stream` + `other`，
 * **照样收录**。
 */
import type { ArtifactKind } from './types.js';

/** 后缀 → 媒体类型。只收最常见的那些，认不出不是错误。 */
const MEDIA_TYPES: Readonly<Record<string, string>> = {
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  json: 'application/json',
  jsonl: 'application/x-ndjson',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  xml: 'application/xml',
  html: 'text/html',
  htm: 'text/html',
  pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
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
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  zip: 'application/zip',
  gz: 'application/gzip',
  tar: 'application/x-tar',
  ts: 'text/x-typescript',
  js: 'text/javascript',
  py: 'text/x-python',
  sh: 'application/x-sh',
  sql: 'application/sql',
  log: 'text/plain',
};

export const DEFAULT_MEDIA_TYPE = 'application/octet-stream';

/** 媒体类型 → 粗分类。按前缀与整型两级匹配，前缀在后（更泛）。 */
const KINDS_BY_TYPE: Readonly<Record<string, ArtifactKind>> = {
  'application/pdf': 'document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'document',
  'text/markdown': 'document',
  'text/html': 'document',
  'text/csv': 'data',
  'text/tab-separated-values': 'data',
  'application/json': 'data',
  'application/x-ndjson': 'data',
  'application/yaml': 'data',
  'application/xml': 'data',
  'application/sql': 'data',
  'application/zip': 'archive',
  'application/gzip': 'archive',
  'application/x-tar': 'archive',
  'text/x-typescript': 'code',
  'text/javascript': 'code',
  'text/x-python': 'code',
  'application/x-sh': 'code',
  'text/plain': 'document',
};

/**
 * 名字最后一段的扩展名，小写、不含点；没有即空串。
 *
 * **`.gitignore` 这类以点开头的名字整个就是"名字"**（`dot <= 0`），不是「空名字 +
 * 扩展名」——把它读成有扩展名，`naming.ts` 那一层就会认为格式已经声明过了。
 */
export function extensionOf(name: string): string {
  const base = name.replaceAll('\\', '/').split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot + 1).toLowerCase();
}

/** 由名称猜媒体类型。认不出即 `application/octet-stream`——**这不是失败**。 */
export function mediaTypeOf(name: string): string {
  return MEDIA_TYPES[extensionOf(name)] ?? DEFAULT_MEDIA_TYPE;
}

/**
 * 由媒体类型定粗分类。
 *
 * `image/*` 走前缀（图像格式太多，逐个列举既列不全也没必要）；其余按整型查表。
 * 都认不出即 `other`——界面对 `other` 的降级形态（图标 + 名称 + 大小）
 * **必须是可用的**，不是缺陷（D9）。
 */
export function kindOf(mediaType: string): ArtifactKind {
  const normalized = mediaType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (normalized.startsWith('image/')) {
    return 'image';
  }
  return KINDS_BY_TYPE[normalized] ?? 'other';
}
