import { PluginManifestError, type PluginCompatDeclaration } from './types.js';

const COMPAT_KEYS = [
  'entry',
  'version',
  'legacyEventVersions',
  'ownedLegacyEventTypes',
  'ownedLegacyToolIds',
] as const;

function fail(message: string): never {
  throw new PluginManifestError(message);
}

function objectOf(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail(`${name} 必须是对象。`);
  }
  return value as Record<string, unknown>;
}

function stringOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    return fail(`${name} 必须是非空字符串。`);
  }
  return value;
}

function packagePathOf(value: unknown, name: string): string {
  const candidate = stringOf(value, name);
  const segments = candidate.split('/');
  if (
    candidate.startsWith('/') ||
    candidate.includes('\\') ||
    candidate.includes('\0') ||
    /^[A-Za-z]:/u.test(candidate) ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    return fail(`${name} 必须位于插件包根内。`);
  }
  return candidate;
}

function exactLegacyIdsOf(value: unknown, name: string): readonly string[] {
  if (!Array.isArray(value)) {
    return fail(`${name} 必须是数组。`);
  }
  const ids = value.map((item) => stringOf(item, name));
  if (
    ids.some(
      (id) =>
        id !== id.trim() ||
        id.includes('*') ||
        id.includes('/') ||
        !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(id),
    )
  ) {
    return fail(`${name} 只能包含无通配符的精确标识。`);
  }
  if (new Set(ids).size !== ids.length) {
    return fail(`${name} 不得包含重复标识。`);
  }
  return Object.freeze(ids);
}

export function parsePluginCompatDeclaration(value: unknown): PluginCompatDeclaration | undefined {
  if (value === undefined) {
    return undefined;
  }
  const name = 'toposPlugin.compat';
  const raw = objectOf(value, name);
  const unknown = Object.keys(raw).filter(
    (key) => !(COMPAT_KEYS as readonly string[]).includes(key),
  );
  if (unknown.length > 0) {
    return fail(`${name} 含未知字段：${unknown.join('、')}。`);
  }
  const version = stringOf(raw.version, `${name}.version`);
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/u.test(version)) {
    return fail(`${name}.version 必须是语义版本。`);
  }
  const ownedLegacyEventTypes = exactLegacyIdsOf(
    raw.ownedLegacyEventTypes,
    `${name}.ownedLegacyEventTypes`,
  );
  const ownedLegacyToolIds = exactLegacyIdsOf(raw.ownedLegacyToolIds, `${name}.ownedLegacyToolIds`);
  if (ownedLegacyEventTypes.length === 0 && ownedLegacyToolIds.length === 0) {
    return fail(`${name} 必须声明至少一个历史事件或工具标识。`);
  }
  return Object.freeze({
    entry: packagePathOf(raw.entry, `${name}.entry`),
    version,
    legacyEventVersions: exactLegacyIdsOf(raw.legacyEventVersions, `${name}.legacyEventVersions`),
    ownedLegacyEventTypes,
    ownedLegacyToolIds,
  });
}
