/**
 * 压缩包解压：`zip` / `tar` / `tar.gz`，**只为技能安装服务**。
 *
 * ## 为什么自己解而不是拖一个依赖
 *
 * `@topos/core` 按可独立发布配置，今天的运行时依赖只有一个。为了"把上传的技能包
 * 解开"再拖进一个解包库（及其传递依赖），换来的东西 `node:zlib` 已经给了大半：
 * gzip 与 deflate 都在标准库里，剩下的只是 tar 的 512 字节头与 zip 的中央目录。
 *
 * 也**不调 `tar` / `unzip` 命令**：那把「包里的路径能不能落到目录外」这条安全判定
 * 交给了这台机器上恰好装了哪个版本的 bsdtar，而这正是本模块唯一不能含糊的地方。
 *
 * ## 三条纪律
 *
 *  1. **先整包解析并校验，再写第一个字节。** 一个恶意包会把穿越项排在最后，
 *     逐项写下去的话前面那些已经落盘了，而调用方只看到一个异常。
 *  2. **路径由我们判，不由包作者说了算。** 绝对路径、任意位置的 `..`、软链项，
 *     三者一律拒绝——Zip Slip 的三种形态。判完还要再做一次
 *     「解析后是否仍在目标目录内」的兜底比较，两道都过才写。
 *  3. **有上限。** 解出来的总字节数与项数都有上限，否则一个几 KB 的包能把盘写满。
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync, inflateRawSync } from 'node:zlib';

/** tar 的块大小。整个格式都以它为单位。 */
const BLOCK = 512;

/** 解出来的总字节数上限，缺省 256 MiB。技能是文档与脚本，量级差着几个数量级。 */
const DEFAULT_MAX_BYTES = 256 * 1024 * 1024;

/** 项数上限。一份技能不会有上万个文件，而一个恶意包可以。 */
const DEFAULT_MAX_ENTRIES = 20_000;

export interface ExtractOptions {
  readonly maxBytes?: number | undefined;
  readonly maxEntries?: number | undefined;
}

/**
 * 后缀表与缺省技能名**住在协议层**（`protocol/archive-names.ts`），这里只转出。
 *
 * 界面要在把几十 MB base64 发出去之前说清"这个后缀我不认"、并预览"会装成什么名字"，
 * 而它引不到本文件——`node:zlib` 进不了 webview 的打包（rollup 当场报
 * `"inflateRawSync" is not exported by "__vite-browser-external"`）。转出而不是各写
 * 一份：两份后缀表漂移的后果**不报错**，只是界面放行了解压侧当场拒绝的东西。
 */
export { ARCHIVE_SUFFIXES, archiveBaseName, isArchiveFile } from '@topos/core/protocol';

interface ArchiveEntry {
  /** 包内路径，**未经清洗**。 */
  readonly name: string;
  readonly kind: 'file' | 'dir';
  readonly data: Uint8Array;
}

class ArchiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArchiveError';
  }
}

function isGzip(bytes: Uint8Array): boolean {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

function isZip(bytes: Uint8Array): boolean {
  return bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function isTar(bytes: Uint8Array): boolean {
  return bytes.length > 265 && Buffer.from(bytes.subarray(257, 262)).toString('ascii') === 'ustar';
}

/** 读一段以 NUL / 空格收尾的 ASCII 字段。 */
function textField(block: Buffer, offset: number, size: number): string {
  const raw = block.subarray(offset, offset + size);
  const end = raw.indexOf(0);
  return raw.subarray(0, end === -1 ? raw.length : end).toString('utf8');
}

function octalField(block: Buffer, offset: number, size: number): number {
  const raw = block.subarray(offset, offset + size);
  if ((raw[0] ?? 0) & 0x80) {
    // base-256 编码，只有超过 8 GiB 的成员才用得上。本模块的上限远在它之下。
    throw new ArchiveError('压缩包里有一个超出支持范围的大文件。');
  }
  const text = raw.toString('ascii').replace(/\0/gu, ' ').trim();
  const value = Number.parseInt(text === '' ? '0' : text, 8);
  if (!Number.isFinite(value) || value < 0) {
    throw new ArchiveError('tar 头里的长度字段不合法，这个包读不了。');
  }
  return value;
}

/** pax 扩展头里的 `path=`。macOS 的 bsdtar 用它承载长路径与非 ASCII 名。 */
function paxPath(data: Uint8Array): string | undefined {
  const text = Buffer.from(data).toString('utf8');
  const match = /(?:^|\n)\d+ path=([^\n]*)\n/u.exec(text);
  return match?.[1];
}

function isZeroBlock(block: Buffer): boolean {
  return block.every((byte) => byte === 0);
}

/** tar 成员的类型标志各代表什么。软链与硬链一律拒绝（见文件头纪律 2）。 */
function kindOfTypeflag(flag: string, name: string): 'file' | 'dir' | 'skip' {
  if (flag === '1' || flag === '2') {
    throw new ArchiveError(`压缩包里有链接项（${name}），已拒绝：它能把写入引到目录之外。`);
  }
  if (flag === '5') {
    return 'dir';
  }
  return flag === '0' || flag === '' || flag === '\0' ? 'file' : 'skip';
}

/**
 * 解析 tar。
 *
 * 只认普通文件、目录、GNU 长名（`L`）与 pax 扩展头（`x` / `g`）；其余类型跳过，
 * 链接类当场拒绝。
 */
function parseTar(bytes: Uint8Array): readonly ArchiveEntry[] {
  const buffer = Buffer.from(bytes);
  const entries: ArchiveEntry[] = [];
  let offset = 0;
  let pendingName: string | undefined;
  while (offset + BLOCK <= buffer.byteLength) {
    const header = buffer.subarray(offset, offset + BLOCK);
    if (isZeroBlock(header)) {
      break;
    }
    const size = octalField(header, 124, 12);
    const dataStart = offset + BLOCK;
    const data = buffer.subarray(dataStart, dataStart + size);
    offset = dataStart + Math.ceil(size / BLOCK) * BLOCK;

    const flag = textField(header, 156, 1);
    if (flag === 'L') {
      pendingName = Buffer.from(data).toString('utf8').replace(/\0+$/u, '');
      continue;
    }
    if (flag === 'x' || flag === 'g') {
      pendingName = paxPath(data) ?? pendingName;
      continue;
    }
    const prefix = textField(header, 345, 155);
    const raw = textField(header, 0, 100);
    const name = pendingName ?? (prefix === '' ? raw : `${prefix}/${raw}`);
    pendingName = undefined;
    const kind = kindOfTypeflag(flag, name);
    if (kind !== 'skip') {
      entries.push({ name, kind, data: kind === 'dir' ? new Uint8Array(0) : data });
    }
  }
  return entries;
}

/** zip 的中央目录尾（EOCD）在文件末尾，注释可变长，因此要往回找签名。 */
function findEndOfCentralDirectory(buffer: Buffer): number {
  const lowest = Math.max(0, buffer.byteLength - 22 - 0xff_ff);
  for (let at = buffer.byteLength - 22; at >= lowest; at -= 1) {
    if (buffer.readUInt32LE(at) === 0x06_05_4b_50) {
      return at;
    }
  }
  throw new ArchiveError('这不是一个可读的 zip：找不到中央目录。');
}

function requireNotZip64(value: number): number {
  if (value === 0xff_ff_ff_ff) {
    throw new ArchiveError('暂不支持 zip64 格式的压缩包。');
  }
  return value;
}

function inflateEntry(method: number, data: Buffer, name: string): Uint8Array {
  if (method === 0) {
    return new Uint8Array(data);
  }
  if (method !== 8) {
    throw new ArchiveError(`压缩包里 ${name} 用了不支持的压缩方法 ${String(method)}。`);
  }
  return new Uint8Array(inflateRawSync(data));
}

/**
 * 解析 zip。
 *
 * **长度一律取自中央目录**，不取本地头：本地头的长度字段允许为 0 并把真实长度
 * 放到数据描述符里，照着它读会读出半个文件。
 */
function parseZip(bytes: Uint8Array): readonly ArchiveEntry[] {
  const buffer = Buffer.from(bytes);
  const eocd = findEndOfCentralDirectory(buffer);
  const count = buffer.readUInt16LE(eocd + 10);
  let at = requireNotZip64(buffer.readUInt32LE(eocd + 16));
  const entries: ArchiveEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(at) !== 0x02_01_4b_50) {
      throw new ArchiveError('zip 的中央目录损坏。');
    }
    const method = buffer.readUInt16LE(at + 10);
    const compressed = requireNotZip64(buffer.readUInt32LE(at + 20));
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const localAt = requireNotZip64(buffer.readUInt32LE(at + 42));
    const name = buffer.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    at += 46 + nameLength + extraLength + commentLength;

    if (buffer.readUInt32LE(localAt) !== 0x04_03_4b_50) {
      throw new ArchiveError(`zip 里 ${name} 的本地头损坏。`);
    }
    const dataAt =
      localAt + 30 + buffer.readUInt16LE(localAt + 26) + buffer.readUInt16LE(localAt + 28);
    const kind = name.endsWith('/') ? 'dir' : 'file';
    entries.push({
      name,
      kind,
      data:
        kind === 'dir'
          ? new Uint8Array(0)
          : inflateEntry(method, buffer.subarray(dataAt, dataAt + compressed), name),
    });
  }
  return entries;
}

function parseArchive(bytes: Uint8Array): readonly ArchiveEntry[] {
  if (isZip(bytes)) {
    return parseZip(bytes);
  }
  const plain = isGzip(bytes) ? new Uint8Array(gunzipSync(bytes)) : bytes;
  if (!isTar(plain)) {
    throw new ArchiveError('认不出这个压缩包的格式：只支持 zip、tar 与 tar.gz。');
  }
  return parseTar(plain);
}

/**
 * 把包内路径判成一个**目标目录之内**的绝对路径，判不了就抛。
 *
 * 两道都做，因为它们挡的不是同一件事：逐段检查挡住 `a/../../b` 这种嵌在中间的
 * 穿越（只看开头的 `../` 挡不住它），末尾的前缀比较则是兜底——将来若多出一种
 * 我们没想到的写法（盘符、UNC），它仍然接不上。
 */
function resolveEntryPath(destination: string, name: string): string {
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

interface Planned {
  readonly target: string;
  readonly kind: 'file' | 'dir';
  readonly data: Uint8Array;
}

function planEntries(
  entries: readonly ArchiveEntry[],
  destination: string,
  options: ExtractOptions,
): readonly Planned[] {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  if (entries.length > maxEntries) {
    throw new ArchiveError(
      `压缩包里有 ${String(entries.length)} 项，超过上限 ${String(maxEntries)}。`,
    );
  }
  let total = 0;
  const planned: Planned[] = [];
  for (const entry of entries) {
    total += entry.data.byteLength;
    if (total > maxBytes) {
      throw new ArchiveError(`解压后的总大小超过上限 ${String(maxBytes)} 字节，已中止。`);
    }
    planned.push({
      target: resolveEntryPath(destination, entry.name),
      kind: entry.kind,
      data: entry.data,
    });
  }
  return planned;
}

/**
 * 把压缩包解到 `destination`。
 *
 * **失败即目标目录被清空**：半个技能会让 `Skill` 拿到一份残缺正文，而模型会照着
 * 它干活；而"解压失败了但目录里有东西"这个中间态没有任何调用方处理得了。
 */
export async function extractArchive(
  archivePath: string,
  destination: string,
  options: ExtractOptions = {},
): Promise<void> {
  const bytes = new Uint8Array(await readFile(archivePath));
  // 解析与路径校验全部做完再写第一个字节：恶意包会把穿越项排在最后。
  const planned = planEntries(parseArchive(bytes), destination, options);
  await mkdir(destination, { recursive: true });
  try {
    for (const item of planned) {
      if (item.kind === 'dir') {
        await mkdir(item.target, { recursive: true });
        continue;
      }
      await mkdir(path.dirname(item.target), { recursive: true });
      await writeFile(item.target, item.data);
    }
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}
