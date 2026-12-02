import { createWriteStream } from 'node:fs';
import { mkdir, open, writeFile, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createInflateRaw } from 'node:zlib';

import { ArchiveError, EntryCounter, resolveEntryPath, safeNumber } from './archive-common.js';
import type { ExtractOptions } from './archive-common.js';

interface ZipEntry {
  readonly name: string;
  readonly target: string;
  readonly kind: 'file' | 'dir';
  readonly method: number;
  readonly compressedSize: number;
  readonly originalSize: number;
  readonly localOffset: number;
  readonly crc32: number;
}

const CRC32_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value >>> 1) ^ (0xed_b8_83_20 & -(value & 1));
  }
  return value >>> 0;
});

async function readAt(file: FileHandle, position: number, size: number): Promise<Buffer> {
  const buffer = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const result = await file.read(buffer, offset, size - offset, position + offset);
    if (result.bytesRead === 0) {
      throw new ArchiveError('zip 在目录或文件内容结束前就中断了。');
    }
    offset += result.bytesRead;
  }
  return buffer;
}

function findEocd(tail: Buffer): number {
  for (let at = tail.byteLength - 22; at >= 0; at -= 1) {
    if (tail.readUInt32LE(at) === 0x06_05_4b_50) {
      return at;
    }
  }
  throw new ArchiveError('这不是一个可读的 zip：找不到中央目录。');
}

async function zip64Directory(
  file: FileHandle,
  eocdPosition: number,
): Promise<{ count: number; offset: number }> {
  if (eocdPosition < 20) {
    throw new ArchiveError('zip64 的中央目录定位信息缺失。');
  }
  const locator = await readAt(file, eocdPosition - 20, 20);
  if (locator.readUInt32LE(0) !== 0x07_06_4b_50) {
    throw new ArchiveError('zip64 的中央目录定位信息损坏。');
  }
  if (locator.readUInt32LE(4) !== 0 || locator.readUInt32LE(16) !== 1) {
    throw new ArchiveError('不支持分卷 zip64 压缩包。');
  }
  const recordOffset = safeNumber(locator.readBigUInt64LE(8), 'zip64 中央目录位置');
  const record = await readAt(file, recordOffset, 56);
  if (record.readUInt32LE(0) !== 0x06_06_4b_50) {
    throw new ArchiveError('zip64 的中央目录损坏。');
  }
  if (record.readUInt32LE(16) !== 0 || record.readUInt32LE(20) !== 0) {
    throw new ArchiveError('不支持分卷 zip64 压缩包。');
  }
  const count = safeNumber(record.readBigUInt64LE(32), 'zip64 文件数量');
  if (safeNumber(record.readBigUInt64LE(24), 'zip64 当前卷文件数量') !== count) {
    throw new ArchiveError('不支持分卷 zip64 压缩包。');
  }
  return {
    count,
    offset: safeNumber(record.readBigUInt64LE(48), 'zip64 中央目录位置'),
  };
}

async function directoryLocation(
  file: FileHandle,
): Promise<{ count: number; offset: number; archiveSize: number }> {
  const archiveSize = (await file.stat()).size;
  const tailSize = Math.min(archiveSize, 22 + 0xff_ff);
  const tailPosition = archiveSize - tailSize;
  const tail = await readAt(file, tailPosition, tailSize);
  const relativeEocd = findEocd(tail);
  const eocd = tail.subarray(relativeEocd);
  if (eocd.readUInt16LE(4) !== 0 || eocd.readUInt16LE(6) !== 0) {
    throw new ArchiveError('不支持分卷 zip 压缩包。');
  }
  const count = eocd.readUInt16LE(10);
  const offset = eocd.readUInt32LE(16);
  if (count !== 0xff_ff && offset !== 0xff_ff_ff_ff) {
    return { count, offset, archiveSize };
  }
  return { ...(await zip64Directory(file, tailPosition + relativeEocd)), archiveSize };
}

function zip64Values(
  extra: Buffer,
  original32: number,
  compressed32: number,
  offset32: number,
): { originalSize: number; compressedSize: number; localOffset: number } {
  let at = 0;
  while (at + 4 <= extra.byteLength) {
    const id = extra.readUInt16LE(at);
    const size = extra.readUInt16LE(at + 2);
    const data = extra.subarray(at + 4, at + 4 + size);
    if (id === 0x00_01) {
      let cursor = 0;
      const take = (fallback: number, label: string): number => {
        if (fallback !== 0xff_ff_ff_ff) {
          return fallback;
        }
        if (cursor + 8 > data.byteLength) {
          throw new ArchiveError('zip64 扩展字段不完整。');
        }
        const value = safeNumber(data.readBigUInt64LE(cursor), label);
        cursor += 8;
        return value;
      };
      return {
        originalSize: take(original32, 'zip64 文件大小'),
        compressedSize: take(compressed32, 'zip64 压缩大小'),
        localOffset: take(offset32, 'zip64 文件位置'),
      };
    }
    at += 4 + size;
  }
  if ([original32, compressed32, offset32].includes(0xff_ff_ff_ff)) {
    throw new ArchiveError('zip64 文件项缺少长度扩展字段。');
  }
  return { originalSize: original32, compressedSize: compressed32, localOffset: offset32 };
}

function kindOf(name: string, versionMadeBy: number, externalAttributes: number): 'file' | 'dir' {
  const unix = versionMadeBy >> 8 === 3;
  const mode = externalAttributes >>> 16;
  if (unix && (mode & 0xf000) === 0xa000) {
    throw new ArchiveError(`压缩包里有链接项（${name}），已拒绝：它能把写入引到目录之外。`);
  }
  return name.endsWith('/') || (unix && (mode & 0xf000) === 0x4000) ? 'dir' : 'file';
}

async function entriesOf(
  file: FileHandle,
  destination: string,
  options: ExtractOptions,
): Promise<{ entries: readonly ZipEntry[]; archiveSize: number }> {
  const location = await directoryLocation(file);
  const counter = new EntryCounter(options);
  const entries: ZipEntry[] = [];
  let at = location.offset;
  for (let index = 0; index < location.count; index += 1) {
    const header = await readAt(file, at, 46);
    if (header.readUInt32LE(0) !== 0x02_01_4b_50) {
      throw new ArchiveError('zip 的中央目录损坏。');
    }
    const flags = header.readUInt16LE(8);
    const method = header.readUInt16LE(10);
    if ((flags & 1) !== 0) {
      throw new ArchiveError('不支持加密的 zip 文件项。');
    }
    if (method !== 0 && method !== 8) {
      throw new ArchiveError(`zip 使用了不支持的压缩方法 ${String(method)}。`);
    }
    const nameLength = header.readUInt16LE(28);
    const extraLength = header.readUInt16LE(30);
    const commentLength = header.readUInt16LE(32);
    if (header.readUInt16LE(34) !== 0) {
      throw new ArchiveError('不支持分卷 zip 压缩包。');
    }
    const variable = await readAt(file, at + 46, nameLength + extraLength);
    const name = variable.subarray(0, nameLength).toString('utf8');
    const sizes = zip64Values(
      variable.subarray(nameLength),
      header.readUInt32LE(24),
      header.readUInt32LE(20),
      header.readUInt32LE(42),
    );
    counter.add();
    counter.addBytes(sizes.originalSize);
    entries.push({
      name,
      target: resolveEntryPath(destination, name),
      kind: kindOf(name, header.readUInt16LE(4), header.readUInt32LE(38)),
      method,
      crc32: header.readUInt32LE(16),
      ...sizes,
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return { entries, archiveSize: location.archiveSize };
}

function verifiedOutput(entry: ZipEntry): Transform {
  let bytes = 0;
  let crc = 0xff_ff_ff_ff;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.byteLength;
      if (bytes > entry.originalSize) {
        callback(new ArchiveError('解压内容超过声明长度，已停止安装。'));
        return;
      }
      for (const byte of chunk) {
        crc = (crc >>> 8) ^ (CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0);
      }
      callback(null, chunk);
    },
    flush(callback) {
      const actualCrc = (crc ^ 0xff_ff_ff_ff) >>> 0;
      if (bytes !== entry.originalSize || actualCrc !== entry.crc32) {
        callback(new ArchiveError(`zip 里 ${entry.name} 的内容校验失败。`));
      } else {
        callback();
      }
    },
  });
}

async function extractFile(file: FileHandle, archiveSize: number, entry: ZipEntry): Promise<void> {
  const local = await readAt(file, entry.localOffset, 30);
  if (local.readUInt32LE(0) !== 0x04_03_4b_50) {
    throw new ArchiveError(`zip 里 ${entry.name} 的本地头损坏。`);
  }
  const dataAt = entry.localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  if (BigInt(dataAt) + BigInt(entry.compressedSize) > BigInt(archiveSize)) {
    throw new ArchiveError(`zip 里 ${entry.name} 的内容超出了压缩包边界。`);
  }
  await mkdir(path.dirname(entry.target), { recursive: true });
  if (entry.compressedSize === 0) {
    if (entry.method !== 0 || entry.originalSize !== 0 || entry.crc32 !== 0) {
      throw new ArchiveError(`zip 里 ${entry.name} 的长度信息不一致。`);
    }
    await writeFile(entry.target, new Uint8Array(0));
    return;
  }
  const input = file.createReadStream({
    start: dataAt,
    end: dataAt + entry.compressedSize - 1,
    autoClose: false,
  });
  const verifier = verifiedOutput(entry);
  const output = createWriteStream(entry.target);
  if (entry.method === 8) {
    await pipeline(input, createInflateRaw(), verifier, output);
  } else {
    await pipeline(input, verifier, output);
  }
}

export async function extractZip(
  archivePath: string,
  destination: string,
  options: ExtractOptions,
): Promise<void> {
  const file = await open(archivePath, 'r');
  try {
    const scanned = await entriesOf(file, destination, options);
    await mkdir(destination, { recursive: true });
    for (const entry of scanned.entries) {
      if (entry.kind === 'dir') {
        await mkdir(entry.target, { recursive: true });
      } else {
        await extractFile(file, scanned.archiveSize, entry);
      }
    }
  } finally {
    await file.close();
  }
}
