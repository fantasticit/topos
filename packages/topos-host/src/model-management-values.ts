import { createHash } from 'node:crypto';
import type { DocStore } from '@topos/core';
import { HostError } from './errors.js';

export function modelError(code: string, message: string): never {
  throw new HostError(code, message);
}

export function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return modelError('INVALID_PARAMS', '模型配置格式无效，请检查输入后重试。');
  }
  return value as Record<string, unknown>;
}

export function text(value: unknown, max = 256): string {
  if (
    typeof value !== 'string' ||
    value.trim() === '' ||
    value.length > max ||
    [...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
  ) {
    return modelError('INVALID_PARAMS', '模型配置字段无效，请检查长度及内容后重试。');
  }
  return value.trim();
}

export function integer(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    return modelError('INVALID_PARAMS', '模型配置数值超出允许范围，请修正后重试。');
  }
  return value;
}

export function strings(value: unknown, max = 10000): string[] {
  if (!Array.isArray(value) || value.length > max) {
    return modelError('INVALID_PARAMS', '模型配置列表超出允许范围，请减少条目后重试。');
  }
  return [...new Set(value.map((entry) => text(entry)))];
}

/** 摘要仅留宿主，不向界面交付凭据指纹。 */
export function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

const queues = new WeakMap<DocStore, Map<string, Promise<unknown>>>();

/** 优先跨进程租约；其余后端在进程内串行，沿用单写者部署约束。 */
export async function exclusive<T>(
  docs: DocStore,
  key: string,
  task: () => Promise<T>,
): Promise<T> {
  if (docs.runExclusive !== undefined) {
    return docs.runExclusive(key, task);
  }
  const entries = queues.get(docs) ?? new Map<string, Promise<unknown>>();
  queues.set(docs, entries);
  const previous = entries.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  entries.set(key, next);
  try {
    return await next;
  } finally {
    if (entries.get(key) === next) {
      entries.delete(key);
    }
  }
}

export function safeEndpoint(raw: unknown): string {
  const value = text(raw, 2048);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return modelError('INVALID_PARAMS', '模型服务地址无效，请填写完整 HTTP(S) 地址。');
  }
  const supported = url.protocol === 'http:' || url.protocol === 'https:';
  if (!supported || url.username || url.password || url.search || url.hash) {
    return modelError('INVALID_PARAMS', '模型服务地址不能包含认证或查询信息，请单独配置凭据。');
  }
  return url.href.replace(/\/+$/, '');
}
