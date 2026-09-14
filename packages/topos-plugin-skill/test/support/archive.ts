/**
 * 手工造压缩包的夹具。
 *
 * **不用 `tar` / `zip` 命令**，两个理由：
 *
 *  1. 路径穿越的用例造不出来——`tar` 与 `zip` 自己就拒绝把 `../` 写进包里，
 *     而那正是要测的那类恶意包；
 *  2. 用例不该依赖某台机器上恰好装了哪个版本的 bsdtar。
 *
 * 字节布局按 ustar 与 PKZIP 的规格写，校验和也算对，因此这些包用真正的
 * `tar` / `unzip` 也打得开。
 */
import { deflateRawSync, gzipSync } from 'node:zlib';

export interface ArchiveEntry {
  /** 包内路径，原样写进去（**含恶意形态**，夹具不做任何清洗）。 */
  readonly name: string;
  readonly contents?: string | undefined;
  /** ustar 类型标志，缺省 `'0'`（普通文件）。`'2'` 是软链，`'5'` 是目录。 */
  readonly typeflag?: string | undefined;
  /** 软链目标，仅 `typeflag: '2'` 用。 */
  readonly linkname?: string | undefined;
}

const BLOCK = 512;

function writeOctal(header: Buffer, value: number, offset: number, width: number): void {
  header.write(`${value.toString(8).padStart(width - 1, '0')}\0`, offset, width, 'ascii');
}

function tarHeader(entry: ArchiveEntry, size: number): Buffer {
  const header = Buffer.alloc(BLOCK);
  header.write(entry.name, 0, 100, 'utf8');
  writeOctal(header, 0o644, 100, 8);
  writeOctal(header, 0, 108, 8);
  writeOctal(header, 0, 116, 8);
  writeOctal(header, size, 124, 12);
  writeOctal(header, 0, 136, 12);
  header.write('        ', 148, 8, 'ascii'); // 校验和先按 8 个空格算
  header.write(entry.typeflag ?? '0', 156, 1, 'ascii');
  header.write(entry.linkname ?? '', 157, 100, 'utf8');
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  let sum = 0;
  for (const byte of header) {
    sum += byte;
  }
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
  return header;
}

function pad(size: number): Buffer {
  const remainder = size % BLOCK;
  return remainder === 0 ? Buffer.alloc(0) : Buffer.alloc(BLOCK - remainder);
}

/** 造一个未压缩的 tar。 */
export function makeTar(entries: readonly ArchiveEntry[]): Buffer {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    const body = Buffer.from(entry.contents ?? '', 'utf8');
    parts.push(tarHeader(entry, body.byteLength), body, pad(body.byteLength));
  }
  // 结尾两个全零块。
  parts.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(parts);
}

export function makeTarGz(entries: readonly ArchiveEntry[]): Buffer {
  return gzipSync(makeTar(entries));
}

/** CRC32：zip 的目录项要它，写错了 `unzip` 会报包损坏。 */
function crc32(data: Buffer): number {
  let crc = 0xff_ff_ff_ff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xed_b8_83_20 & -(crc & 1));
    }
  }
  return (crc ^ 0xff_ff_ff_ff) >>> 0;
}

export interface ZipOptions {
  /** 为真则用 deflate（方法 8），否则原样存储（方法 0）。 */
  readonly deflate?: boolean | undefined;
}

/** 造一个 zip。目录项以 `/` 结尾表达。 */
export function makeZip(entries: readonly ArchiveEntry[], options: ZipOptions = {}): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const raw = Buffer.from(entry.contents ?? '', 'utf8');
    const deflated = options.deflate === true && raw.byteLength > 0;
    const data = deflated ? deflateRawSync(raw) : raw;
    const name = Buffer.from(entry.name, 'utf8');
    const method = deflated ? 8 : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04_03_4b_50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(data.byteLength, 18);
    local.writeUInt32LE(raw.byteLength, 22);
    local.writeUInt16LE(name.byteLength, 26);
    locals.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02_01_4b_50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc32(raw), 16);
    central.writeUInt32LE(data.byteLength, 20);
    central.writeUInt32LE(raw.byteLength, 24);
    central.writeUInt16LE(name.byteLength, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += 30 + name.byteLength + data.byteLength;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06_05_4b_50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.byteLength, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

/** 造一份小内容的 zip64，用来覆盖 64 位目录、长度与偏移字段。 */
export function makeZip64(entry: ArchiveEntry): Buffer {
  const raw = Buffer.from(entry.contents ?? '', 'utf8');
  const name = Buffer.from(entry.name, 'utf8');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04_03_4b_50, 0);
  local.writeUInt16LE(45, 4);
  local.writeUInt32LE(crc32(raw), 14);
  local.writeUInt32LE(raw.byteLength, 18);
  local.writeUInt32LE(raw.byteLength, 22);
  local.writeUInt16LE(name.byteLength, 26);

  const extra = Buffer.alloc(28);
  extra.writeUInt16LE(0x00_01, 0);
  extra.writeUInt16LE(24, 2);
  extra.writeBigUInt64LE(BigInt(raw.byteLength), 4);
  extra.writeBigUInt64LE(BigInt(raw.byteLength), 12);
  extra.writeBigUInt64LE(0n, 20);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02_01_4b_50, 0);
  central.writeUInt16LE(45, 4);
  central.writeUInt16LE(45, 6);
  central.writeUInt32LE(crc32(raw), 16);
  central.writeUInt32LE(0xff_ff_ff_ff, 20);
  central.writeUInt32LE(0xff_ff_ff_ff, 24);
  central.writeUInt16LE(name.byteLength, 28);
  central.writeUInt16LE(extra.byteLength, 30);
  central.writeUInt32LE(0xff_ff_ff_ff, 42);
  const centralOffset = local.byteLength + name.byteLength + raw.byteLength;
  const centralBytes = Buffer.concat([central, name, extra]);

  const zip64End = Buffer.alloc(56);
  zip64End.writeUInt32LE(0x06_06_4b_50, 0);
  zip64End.writeBigUInt64LE(44n, 4);
  zip64End.writeUInt16LE(45, 12);
  zip64End.writeUInt16LE(45, 14);
  zip64End.writeBigUInt64LE(1n, 24);
  zip64End.writeBigUInt64LE(1n, 32);
  zip64End.writeBigUInt64LE(BigInt(centralBytes.byteLength), 40);
  zip64End.writeBigUInt64LE(BigInt(centralOffset), 48);

  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07_06_4b_50, 0);
  locator.writeBigUInt64LE(BigInt(centralOffset + centralBytes.byteLength), 8);
  locator.writeUInt32LE(1, 16);

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06_05_4b_50, 0);
  end.writeUInt16LE(0xff_ff, 8);
  end.writeUInt16LE(0xff_ff, 10);
  end.writeUInt32LE(0xff_ff_ff_ff, 12);
  end.writeUInt32LE(0xff_ff_ff_ff, 16);
  return Buffer.concat([local, name, raw, centralBytes, zip64End, locator, end]);
}
