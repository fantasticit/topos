import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { HistoryFileSnapshot, MaintenanceFile } from '../maintenance-types.js';
import { StoreError } from '../types.js';

export const digestOf = (bytes: string | Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

export function safeMaintenanceKey(value: string): string {
  if (
    typeof value !== 'string' ||
    !value ||
    value.includes('\\') ||
    path.isAbsolute(value) ||
    value.split('/').some((v) => !v || v === '.' || v === '..') ||
    value.includes('\0')
  ) {
    throw new StoreError('INVALID_DOC_KEY', '历史维护位置无效。');
  }
  return value;
}

/** 每层均拒绝符号链接，避免候选被换成根外文件。 */
export async function checkedMaintenancePath(root: string, key: string): Promise<string> {
  const parts = safeMaintenanceKey(key).split('/');
  let current = await realpath(root);
  for (const part of parts) {
    current = path.join(current, part);
    const info = await lstat(current);
    if (info.isSymbolicLink()) {
      throw new StoreError('INVALID_DOC_KEY', '历史维护不允许符号链接。');
    }
  }
  return current;
}

export async function historySnapshot(
  root: string,
  directory: string,
  names: readonly string[],
): Promise<HistoryFileSnapshot> {
  safeMaintenanceKey(directory);
  if (
    directory.startsWith('storage-maintenance') ||
    names.length === 0 ||
    new Set(names).size !== names.length
  ) {
    throw new StoreError('INVALID_ARGUMENT', '历史文件范围无效。');
  }
  const files: MaintenanceFile[] = [];
  for (const name of [...names].sort()) {
    const file = await checkedMaintenancePath(root, `${directory}/${safeMaintenanceKey(name)}`);
    const before = await lstat(file);
    if (!before.isFile()) {
      throw new StoreError('INVALID_ARGUMENT', '历史候选不是常规文件。');
    }
    const bytes = await readFile(file);
    const after = await lstat(file);
    if (
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ino !== after.ino
    ) {
      throw new StoreError('WRITE_CONFLICT', '历史在扫描时发生变化，请重新扫描。');
    }
    files.push({ name, bytes: bytes.length, digest: digestOf(bytes), modifiedAt: after.mtimeMs });
  }
  return { directory, files, fingerprint: digestOf(JSON.stringify(files)) };
}
