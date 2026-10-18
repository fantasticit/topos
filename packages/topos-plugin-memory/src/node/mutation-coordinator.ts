import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import { lock } from 'proper-lockfile';

import type { MemoryMutationCoordinator } from '../repository.js';
import { MemoryError } from '../types.js';

export interface FileMemoryMutationCoordinatorOptions {
  /** 锁键必须落在这个根之内（防越界）；锁文件本身不放在这里。 */
  readonly root: string;
  /**
   * 派生锁目录的落点。由调用方经平台布局的 `dataDir` 取得（见 `memoryLocksDirOf`），
   * 本模块不自行决定它在家目录的哪里。
   */
  readonly locksDir: string;
  readonly timeoutMs?: number | undefined;
  readonly pollMs?: number | undefined;
  readonly staleMs?: number | undefined;
}

interface LockTarget {
  readonly file: string;
  readonly directory: string;
}

const localTails = new Map<string, Promise<void>>();

/**
 * `proper-lockfile` 的陈旧目录回收依赖先检查再删除。同一进程里的多个调用若同时回收同一
 * 目录，会在它们进入库的重试器之前形成 ABA 窗口。这里按规范目标串行化本进程的竞争者；
 * 跨进程互斥仍由 mkdir + mtime 租约承担。
 */
async function waitForLocalTurn(previous: Promise<void>, timeoutMs: number): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      previous,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => {
          reject(
            new MemoryError('write-conflict', '记忆正在由本进程的另一项任务更新，请稍后重试。'),
          );
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timeout !== undefined) {
      clearTimeout(timeout);
    }
  }
}

async function locallyExclusive<T>(
  identity: string,
  timeoutMs: number,
  task: (remainingMs: number) => Promise<T>,
): Promise<T> {
  const startedAt = Date.now();
  const previous = localTails.get(identity) ?? Promise.resolve();
  let open = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const tail = previous.then(() => gate);
  localTails.set(identity, tail);
  try {
    await waitForLocalTurn(previous, timeoutMs);
    return await task(Math.max(0, timeoutMs - (Date.now() - startedAt)));
  } finally {
    open();
    void tail.then(() => {
      if (localTails.get(identity) === tail) {
        localTails.delete(identity);
      }
    });
  }
}

function isNodeError(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

function lockFor(root: string, locksDir: string, key: string): LockTarget {
  const target = path.resolve(root, key);
  const relative = path.relative(root, target);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new MemoryError('invalid-input', `记忆写锁目标不在配置根目录内：${key}。`);
  }
  const identity = process.platform === 'win32' ? relative.toLowerCase() : relative;
  const digest = createHash('sha256').update(identity).digest('hex');
  const base = path.join(locksDir, digest);
  return { file: `${base}.target`, directory: `${base}.lock` };
}

function retryOptions(timeoutMs: number, pollMs: number) {
  const retries = Math.max(0, Math.ceil(timeoutMs / pollMs));
  return retries === 0
    ? 0
    : {
        retries,
        factor: 1,
        minTimeout: pollMs,
        maxTimeout: pollMs,
        randomize: false,
      };
}

async function acquire(
  target: LockTarget,
  timeoutMs: number,
  pollMs: number,
  staleMs: number,
): Promise<() => Promise<void>> {
  await mkdir(path.dirname(target.directory), { recursive: true });
  const stale = Math.max(5_000, staleMs);
  try {
    return await lock(target.file, {
      realpath: false,
      lockfilePath: target.directory,
      stale,
      update: Math.max(1_000, Math.floor(stale / 2)),
      retries: retryOptions(timeoutMs, pollMs),
    });
  } catch (error) {
    if (isNodeError(error, 'ELOCKED')) {
      throw new MemoryError('write-conflict', '记忆正在由另一个进程更新，请稍后重试。', {
        cause: error,
      });
    }
    throw error;
  }
}

/**
 * 跨进程锁委托给经过压力测试的 mkdir + mtime 租约实现。派生锁目录可以安全重建，
 * 权威记忆仍只由仓储活动头提交；这里不再自行实现有 ABA 窗口的“读 owner 后删除”。
 */
export function createFileMemoryMutationCoordinator(
  options: FileMemoryMutationCoordinatorOptions,
): MemoryMutationCoordinator {
  const root = path.resolve(options.root);
  const locksDir = path.resolve(options.locksDir);
  return {
    async runExclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
      const target = lockFor(root, locksDir, key);
      const timeoutMs = options.timeoutMs ?? 30_000;
      return locallyExclusive(target.file, timeoutMs, async (remainingMs) => {
        const release = await acquire(
          target,
          remainingMs,
          Math.max(1, options.pollMs ?? 25),
          options.staleMs ?? 30_000,
        );
        try {
          return await task();
        } finally {
          await release();
        }
      });
    },
  };
}
