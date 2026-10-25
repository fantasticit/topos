/**
 * **本仓唯一一张「能渲染哪些文档」的表。**
 *
 * 格式知识只住在这个包里：插件只问 `supports(name)`（插件那棵源码树守着领域无关禁词表，
 * 一个扩展名都不写）。
 */

/** 需要先经 LibreOffice 转成 PDF 的扩展名。 */
const OFFICE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.doc',
  '.docx',
  '.ppt',
  '.pptx',
  '.xls',
  '.xlsx',
  '.odt',
  '.odp',
  '.ods',
]);

export type DocumentKind = 'pdf' | 'office';
export const PDF_MEDIA_TYPE = 'application/pdf';

/** 媒体类型 → 扩展名：名字里没有扩展名时（如资料库里起名「报告」的产物）用它补。 */
const EXTENSION_BY_MEDIA_TYPE: Readonly<Record<string, string>> = {
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-powerpoint': '.ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.oasis.opendocument.text': '.odt',
  'application/vnd.oasis.opendocument.presentation': '.odp',
  'application/vnd.oasis.opendocument.spreadsheet': '.ods',
};

/**
 * 认得出格式的名字：原名能认就用原名；认不出而媒体类型认得，就在原名后补上对应扩展名。
 * LibreOffice 按扩展名选导入过滤器，没有扩展名的输入它要么猜错、要么拒收。
 */
export function nameWithExtension(name: string, mediaType: string): string {
  if (documentKindOf(name) !== undefined) {
    return name;
  }
  const extension = EXTENSION_BY_MEDIA_TYPE[mediaType];
  return extension === undefined ? name : `${name}${extension}`;
}

/** 取小写扩展名（含点）；路径分隔符两种都认。 */
export function extensionOf(name: string): string | undefined {
  return name
    .replaceAll('\\', '/')
    .split('/')
    .pop()
    ?.toLowerCase()
    .match(/\.[^.]+$/u)?.[0];
}

/** 按名字判类；认不出返回 `undefined`。PDF 另按文件头兜底（见 {@link isPdfBytes}）。 */
export function documentKindOf(name: string): DocumentKind | undefined {
  const extension = extensionOf(name);
  if (extension === '.pdf') {
    return 'pdf';
  }
  return extension !== undefined && OFFICE_EXTENSIONS.has(extension) ? 'office' : undefined;
}

/** `%PDF-` 文件头。 */
export function isPdfBytes(bytes: Uint8Array): boolean {
  return (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

/** 写进转换作业目录的输入文件名：只保留扩展名，原名不进子进程的命令行。 */
export function jobInputNameOf(name: string): string {
  return `input${extensionOf(name) ?? ''}`;
}
