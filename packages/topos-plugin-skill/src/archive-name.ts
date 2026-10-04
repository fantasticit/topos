/** 本插件安装入口与解压入口共享的压缩包后缀。 */
export const ARCHIVE_SUFFIXES = ['.zip', '.tar.gz', '.tgz', '.tar'] as const;

export function isArchiveFile(file: string): boolean {
  const lower = file.toLowerCase();
  return ARCHIVE_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

function lastSegment(file: string): string {
  const flattened = file.replaceAll('\\', '/');
  const cut = flattened.lastIndexOf('/');
  return cut === -1 ? flattened : flattened.slice(cut + 1);
}

export function archiveBaseName(file: string): string {
  const base = lastSegment(file);
  const lower = base.toLowerCase();
  const suffix = ARCHIVE_SUFFIXES.find((one) => lower.endsWith(one));
  return suffix === undefined ? base : base.slice(0, base.length - suffix.length);
}
