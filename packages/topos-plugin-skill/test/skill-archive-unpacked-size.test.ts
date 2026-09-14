/** 解压后的总量超过旧 256 MiB 时仍需沿真实 inflate 路径完整处理。 */
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createDeflateRaw, crc32 } from 'node:zlib';

import { afterEach, describe, expect, it, vi } from 'vitest';

const sink = vi.hoisted((): { root: string | undefined; bytes: number } => ({
  root: undefined,
  bytes: 0,
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const { Writable } = await import('node:stream');
  return {
    ...actual,
    createWriteStream: (
      target: Parameters<typeof actual.createWriteStream>[0],
      ...args: never[]
    ) => {
      if (typeof target === 'string' && sink.root !== undefined && target.startsWith(sink.root)) {
        return new Writable({
          write(chunk: Buffer, _encoding, callback) {
            sink.bytes += chunk.byteLength;
            callback();
          },
        });
      }
      return actual.createWriteStream(target, ...args);
    },
  };
});

import { extractArchive } from '@/archive';

const dirs: string[] = [];

afterEach(async () => {
  sink.root = undefined;
  sink.bytes = 0;
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-archive-unpacked-'));
  dirs.push(made);
  return made;
}

async function compressedZeros(size: number): Promise<{ bytes: Buffer; checksum: number }> {
  const stream = createDeflateRaw();
  const parts: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => parts.push(chunk));
  const block = Buffer.alloc(1024 * 1024);
  let checksum = 0;
  let remaining = size;
  while (remaining > 0) {
    const chunk = remaining >= block.byteLength ? block : block.subarray(0, remaining);
    checksum = crc32(chunk, checksum);
    if (!stream.write(chunk)) {
      await once(stream, 'drain');
    }
    remaining -= chunk.byteLength;
  }
  stream.end();
  await once(stream, 'end');
  return { bytes: Buffer.concat(parts), checksum };
}

function zipOf(
  nameText: string,
  originalSize: number,
  compressed: Buffer,
  checksum: number,
): Buffer {
  const name = Buffer.from(nameText);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04_03_4b_50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(compressed.byteLength, 18);
  local.writeUInt32LE(originalSize, 22);
  local.writeUInt16LE(name.byteLength, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02_01_4b_50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(checksum, 16);
  central.writeUInt32LE(compressed.byteLength, 20);
  central.writeUInt32LE(originalSize, 24);
  central.writeUInt16LE(name.byteLength, 28);

  const directoryOffset = local.byteLength + name.byteLength + compressed.byteLength;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06_05_4b_50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.byteLength + name.byteLength, 12);
  end.writeUInt32LE(directoryOffset, 16);
  return Buffer.concat([local, name, compressed, central, name, end]);
}

describe('解压结果不设固定总字节上限', () => {
  it('超过旧 256 MiB 边界的内容仍完整通过解压与校验', async () => {
    const unpackedSize = 256 * 1024 * 1024 + 1;
    const compressed = await compressedZeros(unpackedSize);
    const home = await tempDir();
    const archive = path.join(home, 'large-output.zip');
    const destination = path.join(home, 'out');
    await writeFile(
      archive,
      zipOf('demo/payload.bin', unpackedSize, compressed.bytes, compressed.checksum),
    );
    sink.root = destination;

    await extractArchive(archive, destination);

    expect(sink.bytes).toBe(unpackedSize);
  });
});
