import type { DocStore } from '@topos/core';
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';

export function preferenceDocuments(host: ToposHost, workspaceId?: string): DocStore {
  const scope =
    workspaceId === undefined
      ? host.process.layout.user(host.userId)
      : host.process.layout.workspace(host.userId, workspaceId);
  return host.process.storage.createDocStore(scope.dataDir('desktop-preferences'));
}
export function preferenceError(code = 'PREFERENCE_UNREADABLE'): HostError {
  return new HostError(
    code,
    '无法读取或保存偏好：配置不可用或已变化。请重新打开设置，核对后重试。',
  );
}
export async function readPreference<T>(
  docs: DocStore,
  key: string,
  decode: (raw: unknown) => T,
): Promise<T | null> {
  const raw = await docs.read(key);
  if (raw === null) {
    return null;
  }
  try {
    return decode(JSON.parse(raw));
  } catch {
    throw preferenceError();
  }
}
export function exclusivePreference<T>(
  docs: DocStore,
  key: string,
  task: () => Promise<T>,
): Promise<T> {
  if (docs.runExclusive === undefined) {
    throw preferenceError('PREFERENCE_LOCK_UNAVAILABLE');
  }
  return docs.runExclusive(key, task);
}
