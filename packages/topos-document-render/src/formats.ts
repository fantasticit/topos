/**
 * **本仓唯一一张「能渲染哪些文档」的表。**
 *
 * 格式知识只住在这个包里：插件只问 `supports(name)`，组合根（尤其是命令行那一侧，它的
 * 源码树守着领域无关禁词表）一个扩展名都不写。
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
