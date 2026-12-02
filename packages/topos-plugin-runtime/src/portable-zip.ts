import { unzipSync } from 'fflate';

export const PORTABLE_LIMITS = {
  archive: 64 * 1024 ** 2,
  total: 128 * 1024 ** 2,
  file: 16 * 1024 ** 2,
  entries: 4096,
} as const;
export function invalidArchive(): never {
  throw new Error('便携包格式或内容无效，请重新生成适用于当前平台的完整安装包。');
}
export function portablePath(name: string): void {
  const parts = name.split('/');
  if (
    parts.length > 64 ||
    parts.some(
      (part) =>
        !part ||
        part === '.' ||
        part === '..' ||
        /[<>:"\\|?*]/u.test(part) ||
        [...part].some((char) => char.charCodeAt(0) < 32) ||
        /[. ]$/u.test(part) ||
        /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(part),
    )
  ) {
    invalidArchive();
  }
}
function directoryEntry(bytes: Buffer, offset: number, end: number) {
  if (offset + 46 > end || bytes.readUInt32LE(offset) !== 0x02014b50) {
    return invalidArchive();
  }
  const size = bytes.readUInt32LE(offset + 24);
  const nameEnd = offset + 46 + bytes.readUInt16LE(offset + 28);
  const next = nameEnd + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
  if (
    next > end ||
    bytes.readUInt16LE(offset + 34) !== 0 ||
    (bytes.readUInt16LE(offset + 8) & 1) !== 0
  ) {
    return invalidArchive();
  }
  const type = (bytes.readUInt32LE(offset + 38) >>> 16) & 0o170000;
  if (type !== 0 && type !== 0o100000) {
    return invalidArchive();
  }
  const name = new TextDecoder('utf-8', { fatal: true }).decode(
    bytes.subarray(offset + 46, nameEnd),
  );
  portablePath(name);
  return { name, size, next };
}
/** 先检查中央目录的类型、路径与展开预算；不接受多卷、ZIP64、链接和加密包。 */
function inspectDirectory(bytes: Buffer): number {
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) && bytes.readUInt32LE(end) !== 0x06054b50) {
    end--;
  }
  if (
    end < Math.max(0, bytes.length - 65557) ||
    end + 22 > bytes.length ||
    end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length
  ) {
    return invalidArchive();
  }
  const count = bytes.readUInt16LE(end + 10);
  let offset = bytes.readUInt32LE(end + 16);
  if (
    bytes.readUInt32LE(end + 4) !== 0 ||
    bytes.readUInt16LE(end + 8) !== count ||
    count > PORTABLE_LIMITS.entries ||
    offset + bytes.readUInt32LE(end + 12) !== end
  ) {
    return invalidArchive();
  }
  const names = new Set<string>();
  let total = 0;
  for (let index = 0; index < count; index++) {
    const entry = directoryEntry(bytes, offset, end);
    const { name, size, next } = entry;
    const normalized = name.normalize('NFC').toLowerCase();
    if (
      names.has(normalized) ||
      size > PORTABLE_LIMITS.file ||
      (total += size) > PORTABLE_LIMITS.total
    ) {
      return invalidArchive();
    }
    names.add(normalized);
    offset = next;
  }
  if (offset !== end) {
    return invalidArchive();
  }
  return count;
}
export function unpackPortableZip(bytes: Buffer): Record<string, Uint8Array> {
  if (bytes.length < 22 || bytes.length > PORTABLE_LIMITS.archive) {
    return invalidArchive();
  }
  const count = inspectDirectory(bytes);
  let total = 0;
  const files = unzipSync(bytes, {
    filter: (entry) => {
      portablePath(entry.name);
      if (
        entry.originalSize > PORTABLE_LIMITS.file ||
        (total += entry.originalSize) > PORTABLE_LIMITS.total
      ) {
        return invalidArchive();
      }
      return true;
    },
  });
  if (Object.keys(files).length !== count) {
    return invalidArchive();
  }
  return files;
}
