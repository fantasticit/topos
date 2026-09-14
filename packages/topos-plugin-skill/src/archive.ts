/**
 * 技能压缩包解压入口。
 *
 * 压缩包与解压结果都按流处理：安装能力不应由单个 JavaScript 内存对象能有多大决定。
 * 安全边界仍然保留在包内路径、链接项与条目数上；失败时整个临时目标会被清空。
 */
import { open, rm } from 'node:fs/promises';

import { ArchiveError, type ExtractOptions } from './archive-common.js';
import { extractTar } from './tar-extract.js';
import { extractZip } from './zip-extract.js';

export type { ExtractOptions } from './archive-common.js';

export { ARCHIVE_SUFFIXES, archiveBaseName, isArchiveFile } from '@topos/core/protocol';

function isGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function isTar(bytes: Uint8Array): boolean {
  return bytes.length >= 262 && Buffer.from(bytes.subarray(257, 262)).toString('ascii') === 'ustar';
}

async function archivePrefix(archivePath: string): Promise<Buffer> {
  const file = await open(archivePath, 'r');
  try {
    const prefix = Buffer.alloc(512);
    const { bytesRead } = await file.read(prefix, 0, prefix.byteLength, 0);
    return prefix.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

/** 把压缩包解到 `destination`；失败时不留下半个技能。 */
export async function extractArchive(
  archivePath: string,
  destination: string,
  options: ExtractOptions = {},
): Promise<void> {
  try {
    const prefix = await archivePrefix(archivePath);
    if (isZip(prefix)) {
      await extractZip(archivePath, destination, options);
      return;
    }
    if (isGzip(prefix)) {
      await extractTar(archivePath, destination, options, true);
      return;
    }
    if (isTar(prefix)) {
      await extractTar(archivePath, destination, options, false);
      return;
    }
    throw new ArchiveError('认不出这个压缩包的格式：只支持 zip、tar 与 tar.gz。');
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}
