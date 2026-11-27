import { AsyncLocalStorage } from 'node:async_hooks';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { StoreError } from '../types.js';
import { canonicalDocIdentity, runFileDocExclusive } from './doc-exclusive.js';

export const MAINTENANCE_DIRECTORY = 'storage-maintenance';
export const REMOVED_FILE = 'removed.json';
export const ACTIVE_FILE = 'active.json';
const context = new AsyncLocalStorage<{ root: string; active: boolean }>();

/** 外层跨进程闸涵盖文档事务与事件发布，嵌套调用不重复取锁。 */
export async function withStorageMaintenanceGate<T>(
  root: string,
  task: () => Promise<T>,
): Promise<T> {
  const canonical = await canonicalDocIdentity(root, root);
  const current = context.getStore();
  if (current?.root === canonical && current.active) {
    return task();
  }
  return runFileDocExclusive(
    canonical,
    path.join(canonical, MAINTENANCE_DIRECTORY, 'gate'),
    async () => {
      const scope = { root: canonical, active: true };
      try {
        return await context.run(scope, task);
      } finally {
        scope.active = false;
      }
    },
  );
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
