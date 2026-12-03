/**
 * `BlobStore` 的本地盘实现：内容寻址。
 *
 * 定位符是内容的 SHA-256 十六进制串，**不含任何路径信息**。目录分层（`ab/cd/…`）
 * 纯属实现细节，换成对象存储后 key 怎么排完全由那边决定，调用方一行都不用改——
 * 前提是没人去解析定位符。所以这里刻意不给它加 scheme、不给分隔符，
 * 让"从定位符拼路径"这件事根本无从下手。
 *
 * 内容寻址顺带得到两个性质：同样的内容只存一份；写入天然幂等，重试不会产生垃圾。
 */
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { BlobEntry, BlobLocator, BlobRef, BlobStore } from '../types.js';
import { StoreError } from '../types.js';

export interface LocalBlobStoreOptions {
  /** 对象库根目录。 */
  readonly root: string;
}

const LOCATOR = /^[0-9a-f]{64}$/;

function assertLocator(locator: BlobLocator): void {
  if (!LOCATOR.test(locator)) {
    // 先于任何文件系统访问拒绝：形如 `../../etc/hosts` 的"定位符"绝不能被当路径解析。
    throw new StoreError('INVALID_LOCATOR', `定位符格式非法：${JSON.stringify(locator)}`);
  }
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
}

async function isMissingBlob(root: string, cause: unknown): Promise<boolean> {
  if (!isMissing(cause)) {
    return false;
  }
  // Windows 在普通文件下查子路径也会返回 ENOENT，读取根目录可取得实际的 ENOTDIR。
  if (process.platform === 'win32') {
    const info = await stat(root).catch((error: unknown) => {
      if (!isMissing(error)) {
        throw error;
      }
      return undefined;
    });
    if (info !== undefined && !info.isDirectory()) {
      await readdir(root);
    }
  }
  return true;
}

async function readLocalBlobRange(
  root: string,
  filePath: string,
  locator: BlobLocator,
  offset: number,
  length: number,
): Promise<{ readonly bytes: Uint8Array; readonly totalBytes: number }> {
  assertLocator(locator);
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1) {
    throw new StoreError('INVALID_ARGUMENT', '对象读取范围无效。');
  }
  const file = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW).catch(
    async (cause: unknown) => {
      if (await isMissingBlob(root, cause)) {
        throw new StoreError('BLOB_NOT_FOUND', `定位符对应的对象不存在：${locator}`, { cause });
      }
      throw cause;
    },
  );
  try {
    const info = await file.stat();
    if (offset > info.size) {
      throw new StoreError('INVALID_ARGUMENT', '对象读取位置超出长度。');
    }
    const bytes = Buffer.alloc(Math.min(length, info.size - offset));
    let read = 0;
    while (read < bytes.length) {
      const result = await file.read(bytes, read, bytes.length - read, offset + read);
      if (result.bytesRead === 0) {
        throw new StoreError('BLOB_CHANGED', '对象在读取时发生变化。');
      }
      read += result.bytesRead;
    }
    return { bytes, totalBytes: info.size };
  } finally {
    await file.close();
  }
}

export function createLocalBlobStore(options: LocalBlobStoreOptions): BlobStore {
  // 两级散列目录：同一目录下堆几十万个文件会让 readdir 与很多文件系统都变慢。
  const fileOf = (locator: BlobLocator): string =>
    path.join(options.root, locator.slice(0, 2), locator.slice(2, 4), locator);

  return {
    async put(content: Uint8Array): Promise<BlobRef> {
      const locator = createHash('sha256').update(content).digest('hex');
      const file = fileOf(locator);
      const existing = await stat(file).catch(() => undefined);
      if (existing !== undefined) {
        return { locator, bytes: existing.size };
      }

      await mkdir(path.dirname(file), { recursive: true });
      // 先写临时文件再 rename：中途崩溃只会留下临时文件，绝不会让某个定位符
      // 指向半截内容——内容寻址下"存在即完整"必须成立。
      const temporary = `${file}.${randomUUID()}.tmp`;
      await writeFile(temporary, content);
      try {
        await rename(temporary, file);
      } catch (cause) {
        await unlink(temporary).catch(() => undefined);
        throw cause;
      }
      return { locator, bytes: content.byteLength };
    },

    async get(locator: BlobLocator): Promise<Uint8Array> {
      assertLocator(locator);
      try {
        const buffer = await readFile(fileOf(locator));
        return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
      } catch (cause) {
        if (await isMissingBlob(options.root, cause)) {
          throw new StoreError('BLOB_NOT_FOUND', `定位符对应的对象不存在：${locator}`, { cause });
        }
        throw cause;
      }
    },

    getRange: (locator, offset, length) =>
      readLocalBlobRange(options.root, fileOf(locator), locator, offset, length),

    async stat(locator: BlobLocator): Promise<BlobRef | undefined> {
      assertLocator(locator);
      const found = await stat(fileOf(locator)).catch(async (cause: unknown) => {
        if (await isMissingBlob(options.root, cause)) {
          return undefined;
        }
        throw cause;
      });
      return found === undefined ? undefined : { locator, bytes: found.size };
    },

    /**
     * 枚举全部对象。两级散列目录是本实现的细节，因此**按文件名判定定位符**
     * 而不是按路径拼：目录层级将来改了，只要文件名仍是定位符，这里就不用动。
     * 文件名不是合法定位符的一律跳过——半途崩溃留下的 `.tmp` 正是这种。
     */
    async list(): Promise<readonly BlobEntry[]> {
      const entries: BlobEntry[] = [];
      const walk = async (dir: string): Promise<void> => {
        const found = await readdir(dir, { withFileTypes: true }).catch(() => []);
        for (const entry of found) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            await walk(full);
          } else if (LOCATOR.test(entry.name)) {
            const info = await stat(full);
            entries.push({ locator: entry.name, bytes: info.size, createdAt: info.mtimeMs });
          }
        }
      };
      await walk(options.root);
      return entries.sort((left, right) => left.locator.localeCompare(right.locator));
    },

    /** 删除对象。散列目录留着不清：空目录几乎不占空间，而并发下清目录会与写入抢路。 */
    async delete(locator: BlobLocator): Promise<boolean> {
      assertLocator(locator);
      try {
        await unlink(fileOf(locator));
        return true;
      } catch (cause) {
        if (await isMissingBlob(options.root, cause)) {
          return false;
        }
        throw cause;
      }
    },
  };
}
