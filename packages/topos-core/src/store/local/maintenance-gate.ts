import { AsyncLocalStorage } from 'node:async_hooks';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileLockObservation } from './maintenance-observation.js';
import { StoreError } from '../types.js';
import { canonicalDocIdentity, runFileDocExclusive } from './doc-exclusive.js';

export const MAINTENANCE_DIRECTORY = 'storage-maintenance';
export const REMOVED_FILE = 'removed.json';
export const ACTIVE_FILE = 'active.json';
const context = new AsyncLocalStorage<{ root: string; active: boolean; shared: boolean }>();

interface AccessEpoch {
  users: number;
  readonly ready: Promise<void>;
  readonly complete: Promise<void>;
  release(): void;
}
interface GateQueue {
  tail: Promise<void>;
  shared?: AccessEpoch | undefined;
}
const queues = new Map<string, GateQueue>();

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function queueFor(root: string): GateQueue {
  let queue = queues.get(root);
  if (queue === undefined) {
    queue = { tail: Promise.resolve() };
    queues.set(root, queue);
  }
  return queue;
}

function openEpoch(root: string, queue: GateQueue, observe: boolean): AccessEpoch {
  const ready = deferred();
  const release = deferred();
  const previous = queue.tail;
  const complete = previous.then(() =>
    runFileDocExclusive(
      root,
      path.join(root, MAINTENANCE_DIRECTORY, 'gate'),
      async () => {
        ready.resolve();
        await release.promise;
      },
      observe ? fileLockObservation() : undefined,
    ),
  );
  // 失败不阻塞后续租约；当前调用者仍经 ready / complete 收到原始错误。
  queue.tail = complete.catch(ready.reject);
  const tail = queue.tail;
  void tail.then(() => {
    if (queue.tail === tail) {
      queues.delete(root);
    }
  });
  return { users: 0, ready: ready.promise, complete, release: release.resolve };
}

async function inScope<T>(root: string, shared: boolean, task: () => Promise<T>): Promise<T> {
  const scope = { root, active: true, shared };
  try {
    return await context.run(scope, task);
  } finally {
    scope.active = false;
  }
}

async function withGate<T>(root: string, shared: boolean, task: () => Promise<T>): Promise<T> {
  const canonical = await canonicalDocIdentity(root, root);
  const current = context.getStore();
  if (current?.root === canonical && current.active) {
    if (!shared && current.shared) {
      throw new StoreError(
        'WRITE_CONFLICT',
        '存储正在使用中，无法启动维护。请结束当前操作后重新安排清理。',
      );
    }
    return task();
  }
  const queue = queueFor(canonical);
  const epoch = (shared && queue.shared) || openEpoch(canonical, queue, !shared);
  // 独占项封闭已有共享批次，后来的普通访问排在维护后面，避免维护饥饿。
  queue.shared = shared ? epoch : undefined;
  epoch.users += 1;
  try {
    await epoch.ready;
    return await inScope(canonical, shared, task);
  } finally {
    epoch.users -= 1;
    if (epoch.users === 0) {
      if (queue.shared === epoch) {
        queue.shared = undefined;
      }
      epoch.release();
      await epoch.complete;
    }
  }
}

/** 普通访问共享本地批次；整个批次仍持有原有跨进程独占租约。 */
export function withStorageAccess<T>(root: string, task: () => Promise<T>): Promise<T> {
  return withGate(root, true, task);
}

/** 维护等待普通访问排空，整段多文件变更仍保持跨进程排他。 */
export function withStorageMaintenanceGate<T>(root: string, task: () => Promise<T>): Promise<T> {
  return withGate(root, false, task);
}

export async function removedDirectories(root: string): Promise<string[]> {
  const raw = await readFile(path.join(root, MAINTENANCE_DIRECTORY, REMOVED_FILE), 'utf8').catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return '[]';
      }
      throw error;
    },
  );
  const value: unknown = JSON.parse(raw);
  if (
    !Array.isArray(value) ||
    !value.every(
      (v) => typeof v === 'string' && v.length > 0 && !v.startsWith('..') && !path.isAbsolute(v),
    )
  ) {
    throw new StoreError('CORRUPT_DOC', '存储维护记录无效，请保留原数据并检查维护记录。');
  }
  return value as string[];
}

export async function assertStorageWritable(root: string, target?: string): Promise<void> {
  const active = await stat(path.join(root, MAINTENANCE_DIRECTORY, ACTIVE_FILE)).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return undefined;
      }
      throw error;
    },
  );
  if (active) {
    throw new StoreError('WRITE_CONFLICT', '存储维护尚未恢复，请重启后台服务后重试。');
  }
  const relative =
    target === undefined ? undefined : path.relative(root, target).split(path.sep).join('/');
  if (
    relative !== undefined &&
    (await removedDirectories(root)).some(
      (dir) => relative === dir || relative.startsWith(`${dir}/`),
    )
  ) {
    throw new StoreError('WRITE_CONFLICT', '该历史已清理，请重新打开任务列表并创建新任务。');
  }
}
