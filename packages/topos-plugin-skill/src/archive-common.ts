import path from 'node:path';

/** 文件数量仍需设防；它与压缩前后字节数无关。 */
export const DEFAULT_MAX_ENTRIES = 20_000;

export interface ExtractOptions {
  readonly maxEntries?: number | undefined;
  readonly maxBytes?: number | undefined;
}

export class ArchiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArchiveError';
  }
}

export class EntryCounter {
  readonly #maximum: number;
  #count = 0;
  #bytes = 0;
  readonly #maxBytes: number;

  constructor(options: ExtractOptions) {
    this.#maxBytes = options.maxBytes ?? Infinity;
    this.#maximum = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  }

  addBytes(bytes: number): void {
    this.#bytes += bytes;
    if (this.#bytes > this.#maxBytes) {
      throw new ArchiveError('解压内容超过大小限制，已停止安装。');
    }
  }

  add(): void {
    this.#count += 1;
    if (this.#count > this.#maximum) {
      throw new ArchiveError(`压缩包里有超过 ${String(this.#maximum)} 项内容，已停止安装。`);
    }
  }
}

/** 把包内路径判成目标目录内的绝对路径。 */
export function resolveEntryPath(destination: string, name: string): string {
  const cleaned = name.replace(/\\/gu, '/').replace(/\/+$/u, '');
  if (cleaned === '' || path.isAbsolute(cleaned) || /^[a-z]:/iu.test(cleaned)) {
    throw new ArchiveError(`压缩包里有一个绝对路径项（${name}），已拒绝。`);
  }
  const segments = cleaned.split('/');
  if (segments.some((segment) => segment === '..')) {
    throw new ArchiveError(`压缩包里有一个越出目标目录的路径（${name}），已拒绝。`);
  }
  const target = path.resolve(destination, ...segments);
  const root = path.resolve(destination);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
    throw new ArchiveError(`压缩包里有一个越出目标目录的路径（${name}），已拒绝。`);
  }
  return target;
}

export function safeNumber(value: bigint, field: string): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ArchiveError(`${field} 超出当前文件系统接口支持的范围。`);
  }
  return Number(value);
}
