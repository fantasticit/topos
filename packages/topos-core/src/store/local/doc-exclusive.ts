import { createHash } from 'node:crypto';
import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';

import { lock } from 'proper-lockfile';

import { StoreError } from '../types.js';

const localTails = new Map<string, Promise<void>>();

function isLocked(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ELOCKED';
}

async function locallyExclusive<T>(identity: string, task: () => Promise<T>): Promise<T> {
  const previous = localTails.get(identity) ?? Promise.resolve();
  let releaseLocal = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    releaseLocal = resolve;
  });
  const tail = previous.then(() => gate);
  localTails.set(identity, tail);
  await previous;
  try {
    return await task();
  } finally {
    releaseLocal();
    void tail.then(() => {
      if (localTails.get(identity) === tail) {
        localTails.delete(identity);
      }
    });
  }
}

/**
 * 本地文档的跨进程写临界区。锁目录是可重建的派生状态，权威内容仍是 DocStore 文档。
 * 同进程先排队，避免多个调用者同时回收同一陈旧租约形成 ABA 窗口；跨进程由
 * `proper-lockfile` 的 mkdir + mtime 租约承担。
 */
export function runFileDocExclusive<T>(
  root: string,
  file: string,
  task: () => Promise<T>,
  observe?: (phase: string, lockfilePath: string) => Promise<void>,
): Promise<T> {
  return canonicalDocIdentity(root, file).then((identity) => {
    const comparable = comparableDocIdentity(identity);
    const lockRoot = path.join(path.dirname(identity), '.topos-doc-locks');
    const digest = createHash('sha256').update(comparable).digest('hex');
    const target = path.join(lockRoot, `${digest}.target`);
    const lockfilePath = path.join(lockRoot, `${digest}.lock`);
    return locallyExclusive(comparable, async () => {
      await mkdir(lockRoot, { recursive: true });
      let release: () => Promise<void>;
      await observe?.('acquire.start', lockfilePath);
      try {
        release = await lock(target, {
          realpath: false,
          lockfilePath,
          stale: 30_000,
          update: 10_000,
          retries: { retries: 1_200, factor: 1, minTimeout: 25, maxTimeout: 25 },
        });
      } catch (error) {
        await observe?.('acquire.failed', lockfilePath);
        if (isLocked(error)) {
          throw new StoreError('WRITE_CONFLICT', '文档正在由另一个进程更新，请稍后重试。', {
            cause: error,
          });
        }
        throw error;
      }
      await observe?.('acquire.end', lockfilePath);
      try {
        return await task();
      } finally {
        await observe?.('release.start', lockfilePath);
        try {
          await release();
        } finally {
          await observe?.('release.end', lockfilePath);
        }
      }
    });
  });
}

/** 同一根目录的真实路径、符号链接、junction 与大小写别名必须得到同一个锁身份。 */
export async function canonicalDocIdentity(root: string, file: string): Promise<string> {
  const resolvedRoot = path.resolve(root);
  await mkdir(resolvedRoot, { recursive: true });
  const canonicalRoot = await realpath(resolvedRoot);
  return path.resolve(canonicalRoot, path.relative(resolvedRoot, path.resolve(file)));
}

/** 比较键可折叠大小写别名，但绝不能拿它访问真实文件系统路径。 */
export function comparableDocIdentity(
  identity: string,
  platform: NodeJS.Platform = process.platform,
): string {
  return platform === 'win32' || platform === 'darwin' ? identity.toLowerCase() : identity;
}
