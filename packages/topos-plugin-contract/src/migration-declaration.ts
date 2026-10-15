import {
  PluginManifestError,
  type PluginLegacySourceDeclaration,
  type PluginMigrationDeclaration,
  type PluginMigrationTargetDeclaration,
} from './types.js';

const DECLARATION_KEYS = ['entry', 'legacySources', 'targets'] as const;
const SOURCE_KEYS = ['id', 'locator', 'selectors', 'required'] as const;
const TARGET_KEYS = ['locator', 'selectors'] as const;

function fail(message: string): never {
  throw new PluginManifestError(message);
}

function recordOf(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail(`${name} 必须是对象。`);
  }
  return value as Record<string, unknown>;
}

function rejectUnknown(
  value: Record<string, unknown>,
  allowed: readonly string[],
  name: string,
): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    fail(`${name} 含未知字段：${unknown.join('、')}。`);
  }
}

function textOf(value: unknown, name: string): string {
  return typeof value === 'string' && value.trim() !== ''
    ? value
    : fail(`${name} 必须是非空字符串。`);
}

function listOf(value: unknown, name: string): readonly unknown[] {
  return Array.isArray(value) ? value : fail(`${name} 必须是数组。`);
}

function packagePathOf(value: unknown, name: string): string {
  const path = textOf(value, name);
  const segments = path.split('/');
  return path.startsWith('/') ||
    path.includes('\\') ||
    path.includes('\0') ||
    /^[A-Za-z]:/u.test(path) ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..')
    ? fail(`${name} 必须位于插件包根内。`)
    : path;
}

function locatorOf(value: unknown, name: string): string {
  const locator = textOf(value, name);
  const separator = locator.indexOf(':');
  const scheme = locator.slice(0, separator);
  const location = locator.slice(separator + 1);
  return !/^[a-z][a-z0-9-]*$/u.test(scheme) ||
    location === '' ||
    location.startsWith('/') ||
    location.includes('\\') ||
    location.includes('\0') ||
    location.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
    ? fail(`${name} 必须是规范的 scheme:relative/path 定位符。`)
    : locator;
}

function selectorsOf(value: unknown, name: string): readonly string[] {
  const selectors = listOf(value, name);
  if (
    selectors.length === 0 ||
    selectors.some(
      (selector) => typeof selector !== 'string' || (selector !== '' && !selector.startsWith('/')),
    )
  ) {
    return fail(`${name} 必须是非空 JSON Pointer 数组；选择整个值时使用空字符串。`);
  }
  if (new Set(selectors).size !== selectors.length) {
    return fail(`${name} 不得重复。`);
  }
  return selectors as readonly string[];
}

function sourceOf(value: unknown, index: number): PluginLegacySourceDeclaration {
  const name = `toposPlugin.migration.legacySources[${index}]`;
  const source = recordOf(value, name);
  rejectUnknown(source, SOURCE_KEYS, name);
  if (source.required !== undefined && typeof source.required !== 'boolean') {
    return fail(`${name}.required 必须是布尔值。`);
  }
  return Object.freeze({
    id: textOf(source.id, `${name}.id`),
    locator: locatorOf(source.locator, `${name}.locator`),
    selectors: selectorsOf(source.selectors, `${name}.selectors`),
    required: source.required ?? true,
  });
}

function targetOf(value: unknown, index: number): PluginMigrationTargetDeclaration {
  const name = `toposPlugin.migration.targets[${index}]`;
  const target = recordOf(value, name);
  rejectUnknown(target, TARGET_KEYS, name);
  return Object.freeze({
    locator: locatorOf(target.locator, `${name}.locator`),
    selectors: selectorsOf(target.selectors, `${name}.selectors`),
  });
}

export function parsePluginMigrationDeclaration(
  value: unknown,
): PluginMigrationDeclaration | undefined {
  if (value === undefined) {
    return undefined;
  }
  const declaration = recordOf(value, 'toposPlugin.migration');
  rejectUnknown(declaration, DECLARATION_KEYS, 'toposPlugin.migration');
  const legacySources = listOf(
    declaration.legacySources,
    'toposPlugin.migration.legacySources',
  ).map(sourceOf);
  const targets = listOf(declaration.targets, 'toposPlugin.migration.targets').map(targetOf);
  if (new Set(legacySources.map((source) => source.id)).size !== legacySources.length) {
    return fail('toposPlugin.migration.legacySources 的 id 不得重复。');
  }
  const targetClaims = targets.flatMap((target) =>
    target.selectors.map((selector) => `${target.locator}\0${selector}`),
  );
  if (new Set(targetClaims).size !== targetClaims.length) {
    return fail('toposPlugin.migration.targets 的 locator + selector 声明不得重复。');
  }
  return Object.freeze({
    entry: packagePathOf(declaration.entry, 'toposPlugin.migration.entry'),
    legacySources: Object.freeze(legacySources),
    targets: Object.freeze(targets),
  });
}
