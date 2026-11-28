/** 清单解析的共用字段读取器：失败一律抛 `PluginManifestError`。 */
import { PluginManifestError } from './types.js';

export function fail(message: string, cause?: unknown): never {
  throw new PluginManifestError(message, cause === undefined ? undefined : { cause });
}

export function objectOf(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail(`${name} 必须是对象。`);
  }
  return value as Record<string, unknown>;
}

export function rejectUnknown(
  value: Record<string, unknown>,
  allowed: readonly string[],
  name: string,
): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    fail(`${name} 含未知字段：${unknown.join('、')}。`);
  }
}

export function stringOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    return fail(`${name} 必须是非空字符串。`);
  }
  return value;
}

export function arrayOf(value: unknown, name: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    return fail(`${name} 必须是数组。`);
  }
  return Object.freeze([...value]);
}

export function packagePathOf(value: unknown, name: string): string {
  const path = stringOf(value, name);
  const segments = path.split('/');
  if (
    path.startsWith('/') ||
    path.includes('\\') ||
    path.includes('\0') ||
    /^[A-Za-z]:/u.test(path) ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    return fail(`${name} 必须位于插件包根内。`);
  }
  return path;
}

export function memberOf<const T extends readonly string[]>(
  value: unknown,
  values: T,
  name: string,
): T[number] {
  const text = stringOf(value, name);
  if (!values.includes(text)) {
    return fail(`${name} 必须是 ${values.join('、')} 之一。`);
  }
  return text as T[number];
}

export function openObject(
  value: unknown,
  name: string,
): Readonly<Record<string, unknown>> | undefined {
  return value === undefined ? undefined : Object.freeze({ ...objectOf(value, name) });
}

export function extensionsOf(
  value: unknown,
): Readonly<{ metadata?: Readonly<Record<string, unknown>> }> | undefined {
  const extensions = openObject(value, 'toposPlugin.extensions');
  if (extensions === undefined) {
    return undefined;
  }
  rejectUnknown(extensions, ['metadata'], 'toposPlugin.extensions');
  const metadata = openObject(extensions.metadata, 'toposPlugin.extensions.metadata');
  return Object.freeze(metadata === undefined ? {} : { metadata });
}
export const DECLARATION_KEYS = [
  'network',
  'connection',
  'protocol',
  'runtime',
  'migration',
  'capability',
  'declares',
  'annotations',
  'extensions',
] as const;
