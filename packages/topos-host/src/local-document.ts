import { userDocKey } from '@topos/core';
import type { ToposHost } from './host.js';
import { HostError } from './errors.js';

export async function readLocalDocument<T>(
  host: ToposHost,
  file: string,
  decode: (raw: unknown) => T,
  initial: () => T,
): Promise<T> {
  const text = await host.process.docs.read(userDocKey(host.userId, file));
  if (text === null) {
    return initial();
  }
  try {
    return decode(JSON.parse(text));
  } catch {
    throw new HostError(
      'LOCAL_DOCUMENT_UNREADABLE',
      '本机设置无法读取。请保留原文件并恢复有效设置后重试。',
    );
  }
}

/** 复用存储原语的跨进程互斥，不以本进程排队冒充原子修订。 */
export async function updateLocalDocument<T>(
  host: ToposHost,
  file: string,
  decode: (raw: unknown) => T,
  initial: () => T,
  mutate: (current: T) => T | Promise<T>,
): Promise<T> {
  const docs = host.process.docs;
  if (docs.runExclusive === undefined) {
    throw new HostError(
      'LOCAL_ATOMIC_WRITE_UNAVAILABLE',
      '当前存储不支持安全保存。请恢复本机存储连接后重试。',
    );
  }
  const key = userDocKey(host.userId, file);
  return docs.runExclusive(key, async () => {
    const next = await mutate(await readLocalDocument(host, file, decode, initial));
    await docs.write(key, `${JSON.stringify(next, null, 2)}\n`);
    return next;
  });
}

export function objectOf(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new HostError('INVALID_PARAMS', '本机设置格式无效。请重新检查输入。');
  }
  return raw as Record<string, unknown>;
}
export function onlyKeys(raw: Record<string, unknown>, allowed: readonly string[]) {
  if (Object.keys(raw).some((key) => !allowed.includes(key))) {
    throw new HostError('INVALID_PARAMS', '本机设置包含不支持的字段。请重新检查输入。');
  }
}
export function revisionOf(raw: unknown): number {
  if (!Number.isSafeInteger(raw) || Number(raw) < 0 || Number(raw) >= Number.MAX_SAFE_INTEGER) {
    throw new HostError('INVALID_PARAMS', '设置修订信息无效。请重新读取后保存。');
  }
  return raw as number;
}
export function requireRevision(current: number, requested: number) {
  if (current !== requested) {
    throw new HostError('DRAFT_CONFLICT', '本机草稿已被其他窗口修改。请重新读取后保存。');
  }
}
