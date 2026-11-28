import { createReadStream } from 'node:fs';
import { mkdir, open, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';

import { ArchiveError, EntryCounter, resolveEntryPath, safeNumber } from './archive-common.js';
import type { ExtractOptions } from './archive-common.js';

const BLOCK = 512;
const MAX_METADATA_BYTES = 1024 * 1024;

class StreamReader {
  readonly #iterator: AsyncIterator<string | Buffer>;
  #remainder = Buffer.alloc(0);
  #received = 0;
  readonly #maximum: number;

  constructor(stream: Readable, maximum = Infinity) {
    this.#maximum = maximum;
    this.#iterator = stream[Symbol.asyncIterator]();
  }

  private async next() {
    const next = await this.#iterator.next();
    if (next.done !== true) {
      this.#received += Buffer.byteLength(next.value);
      if (this.#received > this.#maximum) {
        throw new ArchiveError('解压流超过大小限制，已停止安装。');
      }
    }
    return next;
  }

  async read(size: number, cleanEof = false): Promise<Buffer | undefined> {
    const parts: Buffer[] = [];
    let available = 0;
    while (available < size) {
      if (this.#remainder.byteLength > 0) {
        const take = Math.min(size - available, this.#remainder.byteLength);
        parts.push(this.#remainder.subarray(0, take));
        this.#remainder = this.#remainder.subarray(take);
        available += take;
        continue;
      }
      const next = await this.next();
      if (next.done === true) {
        if (cleanEof && available === 0) {
          return undefined;
        }
        throw new ArchiveError('tar 在一项内容结束前就中断了。');
      }
      this.#remainder = Buffer.from(next.value);
    }
    return Buffer.concat(parts, size);
  }

  async consume(size: number, write?: (chunk: Buffer) => Promise<void>): Promise<void> {
    let remaining = size;
    while (remaining > 0) {
      const chunk = await this.read(Math.min(remaining, 64 * 1024));
      if (chunk === undefined) {
        throw new ArchiveError('tar 内容不完整。');
      }
      await write?.(chunk);
      remaining -= chunk.byteLength;
    }
  }

  async drain(): Promise<void> {
    this.#remainder = Buffer.alloc(0);
    for (;;) {
      const next = await this.next();
      if (next.done === true) {
        return;
      }
    }
  }
}

function textField(block: Buffer, offset: number, size: number): string {
  const raw = block.subarray(offset, offset + size);
  const end = raw.indexOf(0);
  return raw.subarray(0, end === -1 ? raw.length : end).toString('utf8');
}

function numberField(block: Buffer, offset: number, size: number): number {
  const raw = block.subarray(offset, offset + size);
  if (((raw[0] ?? 0) & 0x80) !== 0) {
    let value = BigInt((raw[0] ?? 0) & 0x7f);
    for (const byte of raw.subarray(1)) {
      value = (value << 8n) | BigInt(byte);
    }
    return safeNumber(value, 'tar 头里的长度');
  }
  const text = raw.toString('ascii').replace(/\0/gu, ' ').trim();
  const value = Number.parseInt(text === '' ? '0' : text, 8);
  if (!Number.isFinite(value) || value < 0) {
    throw new ArchiveError('tar 头里的长度字段不合法，这个包读不了。');
  }
  return value;
}

function paxPath(data: Buffer): string | undefined {
  return /(?:^|\n)\d+ path=([^\n]*)\n/u.exec(data.toString('utf8'))?.[1];
}

function isZeroBlock(block: Buffer): boolean {
  return block.every((byte) => byte === 0);
}

function entryName(header: Buffer, pendingName: string | undefined): string {
  const prefix = textField(header, 345, 155);
  const raw = textField(header, 0, 100);
  return pendingName ?? (prefix === '' ? raw : `${prefix}/${raw}`);
}

function typeOf(header: Buffer, name: string): 'file' | 'dir' | 'metadata' | 'skip' {
  const flag = textField(header, 156, 1);
  if (flag === '1' || flag === '2') {
    throw new ArchiveError(`压缩包里有链接项（${name}），已拒绝：它能把写入引到目录之外。`);
  }
  if (flag === 'L' || flag === 'x' || flag === 'g') {
    return 'metadata';
  }
  if (flag === '5') {
    return 'dir';
  }
  return flag === '0' || flag === '' || flag === '\0' ? 'file' : 'skip';
}

async function writePayload(reader: StreamReader, size: number, file: FileHandle): Promise<void> {
  await reader.consume(size, async (chunk) => {
    let offset = 0;
    while (offset < chunk.byteLength) {
      const { bytesWritten } = await file.write(chunk, offset, chunk.byteLength - offset);
      if (bytesWritten === 0) {
        throw new ArchiveError('写入解压文件时没有取得进展。');
      }
      offset += bytesWritten;
    }
  });
}

async function metadataPayload(reader: StreamReader, size: number): Promise<Buffer> {
  if (size > MAX_METADATA_BYTES) {
    throw new ArchiveError('tar 的路径扩展头过长，无法安全处理。');
  }
  return (await reader.read(size)) ?? Buffer.alloc(0);
}

async function extractEntries(reader: StreamReader, destination: string, options: ExtractOptions) {
  const counter = new EntryCounter(options);
  let pendingName: string | undefined;
  for (;;) {
    const header = await reader.read(BLOCK, true);
    if (header === undefined || isZeroBlock(header)) {
      return;
    }
    if (textField(header, 257, 5) !== 'ustar') {
      throw new ArchiveError('这不是一个可读的 tar：文件头缺少 ustar 标记。');
    }
    const size = numberField(header, 124, 12);
    counter.addBytes(size);
    const name = entryName(header, pendingName);
    const kind = typeOf(header, name);
    pendingName = undefined;
    if (kind === 'metadata') {
      const payload = await metadataPayload(reader, size);
      const flag = textField(header, 156, 1);
      pendingName = flag === 'L' ? payload.toString('utf8').replace(/\0+$/u, '') : paxPath(payload);
    } else if (kind === 'skip') {
      await reader.consume(size);
    } else {
      counter.add();
      const target = resolveEntryPath(destination, name);
      if (kind === 'dir') {
        await mkdir(target, { recursive: true });
        await reader.consume(size);
      } else {
        await mkdir(path.dirname(target), { recursive: true });
        const file = await open(target, 'w');
        try {
          await writePayload(reader, size, file);
        } finally {
          await file.close();
        }
      }
    }
    await reader.consume((BLOCK - (size % BLOCK)) % BLOCK);
  }
}

export async function extractTar(
  archivePath: string,
  destination: string,
  options: ExtractOptions,
  gzip: boolean,
): Promise<void> {
  const source = createReadStream(archivePath);
  const stream = gzip ? source.pipe(createGunzip()) : source;
  if (gzip) {
    source.on('error', (error) => {
      stream.destroy(error);
    });
  }
  await mkdir(destination, { recursive: true });
  try {
    const maximum =
      options.maxBytes === undefined
        ? Infinity
        : options.maxBytes + (options.maxEntries ?? 20_000) * 1024 + 1024;
    const reader = new StreamReader(stream, maximum);
    await extractEntries(reader, destination, options);
    await reader.drain();
  } finally {
    stream.destroy();
    source.destroy();
  }
}
