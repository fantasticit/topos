import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import { lock } from 'proper-lockfile';

import type { AutomationMutationCoordinator } from './store.js';

const localTails = new Map<string, Promise<void>>();

export class AutomationMutationConflictError extends Error {
  constructor(cause: unknown) {
    super('定时任务正在由另一个进程更新，请稍后重试。', { cause });
    this.name = 'AutomationMutationConflictError';
  }
}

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
 * 任务文档的跨进程互斥。锁目录是可重建的派生状态；权威数据仍是 DocStore 文档。
 * 形状与记忆插件的 mutation coordinator 相同，避免另造一套有 ABA 窗口的锁协议。
 */
export function createFileAutomationMutationCoordinator(
  home: string,
): AutomationMutationCoordinator {
  const root = path.resolve(home, '.topos-automation-locks');
  return {
    runExclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
      const digest = createHash('sha256').update(key).digest('hex');
      const target = path.join(root, `${digest}.target`);
      const lockfilePath = path.join(root, `${digest}.lock`);
      return locallyExclusive(target, async () => {
        await mkdir(root, { recursive: true });
        let release: () => Promise<void>;
        try {
          release = await lock(target, {
            realpath: false,
            lockfilePath,
            stale: 30_000,
            update: 10_000,
            retries: { retries: 1_200, factor: 1, minTimeout: 25, maxTimeout: 25 },
          });
        } catch (error) {
          throw isLocked(error) ? new AutomationMutationConflictError(error) : error;
        }
        try {
          return await task();
        } finally {
          await release();
        }
      });
    },
  };
}
