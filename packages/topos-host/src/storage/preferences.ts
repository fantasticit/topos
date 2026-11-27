import { userDocKey, type DocStore, type ProcessContext } from '@topos/core';
import { HostError } from '../errors.js';
import { validateStorageDirectory } from './directories.js';
import type { StorageDirectoryKind, StoragePreferences } from './types.js';

export function storageKey(userId: string, ...parts: string[]): string {
  return userDocKey(userId, 'desktop-storage', ...parts);
}

const defaults = (): StoragePreferences => ({
  schemaVersion: 1,
  revision: 0,
  directories: {},
  archive: { enabled: false, days: 7 },
  historyWarning: { muted: false },
});

function preferencesOf(raw: unknown): StoragePreferences {
  const value = raw as StoragePreferences | null;
  if (
    !value ||
    value.schemaVersion !== 1 ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0 ||
    !value.directories ||
    !value.archive ||
    typeof value.archive.enabled !== 'boolean' ||
    ![7, 30, 90].includes(value.archive.days) ||
    !value.historyWarning ||
    typeof value.historyWarning.muted !== 'boolean'
  ) {
    throw new HostError('STORAGE_CORRUPT', '存储偏好无法读取，请保留配置并检查文件权限或内容。');
  }
  for (const [key, directory] of Object.entries(value.directories)) {
    if (!['dialogue', 'projects', 'exports'].includes(key) || typeof directory !== 'string') {
      throw new HostError('STORAGE_CORRUPT', '目录偏好无效，请重新选择文件位置。');
    }
  }
  return value;
}

export async function readStoragePreferences(
  docs: DocStore,
  userId: string,
): Promise<StoragePreferences> {
  const raw = await docs.read(storageKey(userId, 'preferences.json'));
  if (raw === null) {
    return defaults();
  }
  try {
    return preferencesOf(JSON.parse(raw));
  } catch {
    throw new HostError('STORAGE_CORRUPT', '存储偏好无法读取，请保留配置并检查文件权限或内容。');
  }
}

export interface StoragePreferencePatch {
  readonly directories?: Partial<Record<StorageDirectoryKind, string | null>>;
  readonly archive?: StoragePreferences['archive'];
  readonly historyWarning?: StoragePreferences['historyWarning'];
  readonly backupDirectory?: string | null;
}

export async function updateStoragePreferences(
  runtime: ProcessContext,
  userId: string,
  expectedRevision: number,
  patch: StoragePreferencePatch,
): Promise<StoragePreferences> {
  const key = storageKey(userId, 'preferences.json');
  const directories: Partial<Record<StorageDirectoryKind, string | null>> = {};
  for (const [kind, value] of Object.entries(patch.directories ?? {})) {
    if (!['dialogue', 'projects', 'exports'].includes(kind)) {
      throw new HostError('STORAGE_INVALID', '目录类型无效，请重新打开文件位置设置。');
    }
    directories[kind as StorageDirectoryKind] =
      value === null ? null : await validateStorageDirectory(runtime, value);
  }
  const backup =
    patch.backupDirectory === undefined || patch.backupDirectory === null
      ? patch.backupDirectory
      : await validateStorageDirectory(runtime, patch.backupDirectory);
  if (!runtime.docs.runExclusive) {
    throw new HostError('STORAGE_UNSUPPORTED', '当前存储不支持安全保存，请使用本机存储后重试。');
  }
  return runtime.docs.runExclusive(key, async () => {
    const current = await readStoragePreferences(runtime.docs, userId);
    if (current.revision !== expectedRevision) {
      throw new HostError('STORAGE_CONFLICT', '存储偏好已在其他窗口更新，请刷新后重试。');
    }
    const nextDirectories = { ...current.directories };
    for (const [kind, value] of Object.entries(directories)) {
      if (value === null) {
        delete nextDirectories[kind as StorageDirectoryKind];
      } else {
        nextDirectories[kind as StorageDirectoryKind] = value;
      }
    }
    const next = preferencesOf({
      ...current,
      ...patch,
      directories: nextDirectories,
      revision: current.revision + 1,
      backupDirectory: backup === null ? undefined : (backup ?? current.backupDirectory),
    });
    const threshold = next.historyWarning.thresholdBytes;
    if (
      threshold !== undefined &&
      (!Number.isSafeInteger(threshold) || threshold < 1e9 || threshold > 1e12)
    ) {
      throw new HostError('STORAGE_INVALID', '提醒阈值无效，请输入 1 至 1000 GB。');
    }
    await runtime.docs.write(key, JSON.stringify(next));
    return next;
  });
}
