import {
  PluginManifestError,
  type PluginCapabilityDeclaration,
  type PluginCatalogDeclaration,
  type PluginCliCommandDeclaration,
  type PluginContributionDeclarations,
  type PluginDependencyDeclaration,
  type PluginExpertPackageMigrationDeclaration,
  type PluginLegacySourceDeclaration,
  type PluginMigrationDeclaration,
  type PluginMigrationTargetDeclaration,
  type PluginProtocolVersion,
  type PluginSurfaceDeclaration,
  type PluginSurfaceLayout,
  type PluginSurfaceLifecycle,
  type PluginSurfaceSlot,
  type ToposPluginManifest,
} from './types.js';
import { parsePluginCompatDeclaration } from './compat-declaration.js';
import { parseLegacyCliCompatibilities } from './legacy-cli-compatibility.js';
import { parseToolDeclarations } from './tool-declaration.js';

const DECLARATION_KEYS = [
  'protocol',
  'runtime',
  'compat',
  'migration',
  'capability',
  'declares',
  'annotations',
  'extensions',
] as const;
const CAPABILITY_KEYS = [
  'key',
  'title',
  'description',
  'icon',
  'activation',
  'activationDescription',
  'defaultEnabled',
  'dependencies',
  'requires',
  'modelSlots',
  'environmentKey',
  'pinnedReason',
] as const;
const CONTRIBUTION_KEYS = [
  'tools',
  'prompts',
  'controls',
  'topics',
  'surfaces',
  'appActions',
  'catalogs',
  'cliCommands',
  'legacyCliCompatibilities',
  'diagnostics',
  'events',
  'interceptors',
  'inputTransforms',
  'runs',
  'lifecycles',
  'expertPackageMigrations',
  'expertPackageProjections',
  'sessionProjections',
  'sessionPolicies',
  'backgroundServices',
  'providedSlots',
  'consumedSlots',
] as const;
const SURFACE_KEYS = [
  'id',
  'title',
  'icon',
  'slot',
  'layout',
  'entry',
  'lifecycle',
  'conversationVisibility',
  'settingsPlacement',
] as const;
const SURFACE_SLOTS = [
  'route',
  'settings',
  'transcript-card',
  'composer-addon',
  'conversation-overlay',
  'input-request',
] as const;
const SURFACE_LAYOUTS = ['page', 'workspace', 'panel', 'inline'] as const;
const SURFACE_LIFECYCLES = ['runtime', 'management'] as const;
const CLI_COMMAND_KEYS = ['id', 'title', 'description'] as const;
const CATALOG_KEYS = ['id', 'projectionTarget'] as const;
const EXPERT_PACKAGE_MIGRATION_KEYS = ['id', 'entry'] as const;
const MIGRATION_KEYS = ['entry', 'legacySources', 'targets'] as const;
const LEGACY_SOURCE_KEYS = ['id', 'locator', 'selectors', 'required'] as const;
const MIGRATION_TARGET_KEYS = ['locator', 'selectors'] as const;

function fail(message: string, cause?: unknown): never {
  throw new PluginManifestError(message, cause === undefined ? undefined : { cause });
}

function objectOf(value: unknown, name: string): Record<string, unknown> {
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

function stringOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    return fail(`${name} 必须是非空字符串。`);
  }
  return value;
}

function arrayOf(value: unknown, name: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    return fail(`${name} 必须是数组。`);
  }
  return Object.freeze([...value]);
}

function stringArrayOf(value: unknown, name: string): readonly string[] {
  const items = arrayOf(value, name);
  if (items.some((item) => typeof item !== 'string' || item.trim() === '')) {
    return fail(`${name} 必须是非空字符串数组。`);
  }
  return items as readonly string[];
}

function uniqueStringArrayOf(value: unknown, name: string): readonly string[] {
  const items = stringArrayOf(value, name);
  if (new Set(items).size !== items.length) {
    return fail(`${name} 不得重复。`);
  }
  return items;
}

function selectorArrayOf(value: unknown, name: string): readonly string[] {
  const items = arrayOf(value, name);
  if (items.length === 0 || items.some((item) => typeof item !== 'string')) {
    return fail(`${name} 必须是非空字符串数组；选择整个已定位值时使用空字符串。`);
  }
  return items as readonly string[];
}

function dependencyOf(value: unknown, index: number): PluginDependencyDeclaration {
  const name = `toposPlugin.capability.dependencies[${index}]`;
  const raw = objectOf(value, name);
  rejectUnknown(raw, ['id', 'range', 'required'], name);
  if (typeof raw.required !== 'boolean') {
    return fail(`${name}.required 必须是布尔值。`);
  }
  return Object.freeze({
    id: stringOf(raw.id, `${name}.id`),
    range: stringOf(raw.range, `${name}.range`),
    required: raw.required,
  });
}

function dependenciesOf(value: unknown): readonly PluginDependencyDeclaration[] {
  return Object.freeze(arrayOf(value, 'toposPlugin.capability.dependencies').map(dependencyOf));
}

function protocolOf(value: unknown): PluginProtocolVersion {
  const text = stringOf(value, 'toposPlugin.protocol');
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.exec(text);
  if (match === null) {
    return fail('toposPlugin.protocol 必须是 major.minor。');
  }
  return Object.freeze({ major: Number(match[1]), minor: Number(match[2]) });
}

function packagePathOf(value: unknown, name: string): string {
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

function memberOf<const T extends readonly string[]>(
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

function surfaceOf(value: unknown, index: number): PluginSurfaceDeclaration {
  const name = `toposPlugin.declares.surfaces[${index}]`;
  const raw = objectOf(value, name);
  rejectUnknown(raw, SURFACE_KEYS, name);
  const slot = memberOf(raw.slot, SURFACE_SLOTS, `${name}.slot`) as PluginSurfaceSlot;
  const layout = memberOf(raw.layout, SURFACE_LAYOUTS, `${name}.layout`) as PluginSurfaceLayout;
  const lifecycle = memberOf(
    raw.lifecycle,
    SURFACE_LIFECYCLES,
    `${name}.lifecycle`,
  ) as PluginSurfaceLifecycle;
  if (lifecycle === 'management' && slot !== 'settings') {
    return fail(`${name} 的 management 生命周期只允许用于 settings 槽。`);
  }
  const conversationVisibility =
    raw.conversationVisibility === undefined
      ? undefined
      : memberOf(
          raw.conversationVisibility,
          ['all', 'pinned'] as const,
          `${name}.conversationVisibility`,
        );
  if (conversationVisibility !== undefined && slot !== 'conversation-overlay') {
    return fail(`${name}.conversationVisibility 只允许用于 conversation-overlay 槽。`);
  }
  const settingsPlacement =
    raw.settingsPlacement === undefined
      ? undefined
      : memberOf(
          raw.settingsPlacement,
          ['plugin', 'diagnostics'] as const,
          `${name}.settingsPlacement`,
        );
  if (settingsPlacement !== undefined && slot !== 'settings') {
    return fail(`${name}.settingsPlacement 只允许用于 settings 槽。`);
  }
  if (slot === 'input-request' && layout !== 'inline') {
    return fail(`${name} 的 input-request 槽只允许使用 inline 布局。`);
  }
  return Object.freeze({
    id: stringOf(raw.id, `${name}.id`),
    title: stringOf(raw.title, `${name}.title`),
    icon: stringOf(raw.icon, `${name}.icon`),
    slot,
    layout,
    entry: packagePathOf(raw.entry, `${name}.entry`),
    lifecycle,
    ...(conversationVisibility === undefined ? {} : { conversationVisibility }),
    ...(settingsPlacement === undefined ? {} : { settingsPlacement }),
  });
}

function surfacesOf(value: unknown): readonly PluginSurfaceDeclaration[] {
  return Object.freeze(arrayOf(value, 'toposPlugin.declares.surfaces').map(surfaceOf));
}

function legacySourceOf(value: unknown, index: number): PluginLegacySourceDeclaration {
  const name = `toposPlugin.migration.legacySources[${index}]`;
  const raw = objectOf(value, name);
  rejectUnknown(raw, LEGACY_SOURCE_KEYS, name);
  if (raw.required !== undefined && typeof raw.required !== 'boolean') {
    return fail(`${name}.required 必须是布尔值。`);
  }
  return Object.freeze({
    id: stringOf(raw.id, `${name}.id`),
    locator: stringOf(raw.locator, `${name}.locator`),
    selectors: selectorArrayOf(raw.selectors, `${name}.selectors`),
    required: raw.required ?? true,
  });
}

function migrationTargetOf(value: unknown, index: number): PluginMigrationTargetDeclaration {
  const name = `toposPlugin.migration.targets[${index}]`;
  const raw = objectOf(value, name);
  rejectUnknown(raw, MIGRATION_TARGET_KEYS, name);
  return Object.freeze({
    locator: stringOf(raw.locator, `${name}.locator`),
    selectors: selectorArrayOf(raw.selectors, `${name}.selectors`),
  });
}

function migrationOf(value: unknown): PluginMigrationDeclaration | undefined {
  if (value === undefined) {
    return undefined;
  }
  const raw = objectOf(value, 'toposPlugin.migration');
  rejectUnknown(raw, MIGRATION_KEYS, 'toposPlugin.migration');
  const legacySources = arrayOf(raw.legacySources, 'toposPlugin.migration.legacySources').map(
    legacySourceOf,
  );
  const targets = arrayOf(raw.targets, 'toposPlugin.migration.targets').map(migrationTargetOf);
  const ids = legacySources.map((source) => source.id);
  if (new Set(ids).size !== ids.length) {
    return fail('toposPlugin.migration.legacySources 的 id 不得重复。');
  }
  return Object.freeze({
    entry: packagePathOf(raw.entry, 'toposPlugin.migration.entry'),
    legacySources: Object.freeze(legacySources),
    targets: Object.freeze(targets),
  });
}

function capabilityOf(value: unknown, pluginId: string): PluginCapabilityDeclaration {
  const raw = objectOf(value, 'toposPlugin.capability');
  rejectUnknown(raw, CAPABILITY_KEYS, 'toposPlugin.capability');
  if (typeof raw.defaultEnabled !== 'boolean') {
    return fail('toposPlugin.capability.defaultEnabled 必须是布尔值。');
  }
  const capability: PluginCapabilityDeclaration = {
    // 1.0 清单没有这两格；缺省保持可读，随仓插件全部显式声明。
    key: raw.key === undefined ? pluginId : stringOf(raw.key, 'toposPlugin.capability.key'),
    title: stringOf(raw.title, 'toposPlugin.capability.title'),
    description: stringOf(raw.description, 'toposPlugin.capability.description'),
    activation:
      raw.activation === undefined
        ? 'next-run'
        : memberOf(
            raw.activation,
            ['immediate', 'next-run'] as const,
            'toposPlugin.capability.activation',
          ),
    defaultEnabled: raw.defaultEnabled,
    dependencies: dependenciesOf(raw.dependencies),
    requires:
      raw.requires === undefined
        ? Object.freeze([])
        : stringArrayOf(raw.requires, 'toposPlugin.capability.requires'),
    modelSlots: arrayOf(raw.modelSlots, 'toposPlugin.capability.modelSlots'),
    ...(raw.environmentKey === undefined
      ? {}
      : {
          environmentKey: stringOf(raw.environmentKey, 'toposPlugin.capability.environmentKey'),
        }),
    ...(raw.pinnedReason === undefined
      ? {}
      : { pinnedReason: stringOf(raw.pinnedReason, 'toposPlugin.capability.pinnedReason') }),
    ...(raw.icon === undefined ? {} : { icon: objectOf(raw.icon, 'toposPlugin.capability.icon') }),
    ...(raw.activationDescription === undefined
      ? {}
      : {
          activationDescription: stringOf(
            raw.activationDescription,
            'toposPlugin.capability.activationDescription',
          ),
        }),
  };
  return Object.freeze(capability);
}

function contributionsOf(value: unknown): PluginContributionDeclarations {
  const raw = objectOf(value, 'toposPlugin.declares');
  rejectUnknown(raw, CONTRIBUTION_KEYS, 'toposPlugin.declares');
  return Object.freeze({
    tools: parseToolDeclarations(raw.tools),
    prompts: arrayOf(raw.prompts, 'toposPlugin.declares.prompts'),
    controls: stringArrayOf(raw.controls, 'toposPlugin.declares.controls'),
    topics:
      raw.topics === undefined
        ? Object.freeze([])
        : uniqueStringArrayOf(raw.topics, 'toposPlugin.declares.topics'),
    surfaces: surfacesOf(raw.surfaces),
    appActions: arrayOf(raw.appActions, 'toposPlugin.declares.appActions'),
    catalogs: catalogsOf(raw.catalogs),
    cliCommands:
      raw.cliCommands === undefined
        ? Object.freeze([])
        : Object.freeze(
            arrayOf(raw.cliCommands, 'toposPlugin.declares.cliCommands').map(cliCommandOf),
          ),
    ...(raw.legacyCliCompatibilities === undefined
      ? {}
      : {
          legacyCliCompatibilities: parseLegacyCliCompatibilities(raw.legacyCliCompatibilities),
        }),
    diagnostics:
      raw.diagnostics === undefined
        ? Object.freeze([])
        : arrayOf(raw.diagnostics, 'toposPlugin.declares.diagnostics'),
    events: arrayOf(raw.events, 'toposPlugin.declares.events'),
    interceptors: arrayOf(raw.interceptors, 'toposPlugin.declares.interceptors'),
    ...(raw.inputTransforms === undefined
      ? {}
      : {
          inputTransforms: arrayOf(raw.inputTransforms, 'toposPlugin.declares.inputTransforms'),
        }),
    ...(raw.runs === undefined ? {} : { runs: arrayOf(raw.runs, 'toposPlugin.declares.runs') }),
    ...(raw.lifecycles === undefined
      ? {}
      : { lifecycles: arrayOf(raw.lifecycles, 'toposPlugin.declares.lifecycles') }),
    ...(raw.expertPackageMigrations === undefined
      ? {}
      : {
          expertPackageMigrations: expertPackageMigrationsOf(raw.expertPackageMigrations),
        }),
    ...(raw.expertPackageProjections === undefined
      ? {}
      : {
          expertPackageProjections: arrayOf(
            raw.expertPackageProjections,
            'toposPlugin.declares.expertPackageProjections',
          ),
        }),
    ...(raw.sessionProjections === undefined
      ? {}
      : {
          sessionProjections: arrayOf(
            raw.sessionProjections,
            'toposPlugin.declares.sessionProjections',
          ),
        }),
    ...(raw.sessionPolicies === undefined
      ? {}
      : {
          sessionPolicies: arrayOf(raw.sessionPolicies, 'toposPlugin.declares.sessionPolicies'),
        }),
    backgroundServices: arrayOf(raw.backgroundServices, 'toposPlugin.declares.backgroundServices'),
    providedSlots: arrayOf(raw.providedSlots, 'toposPlugin.declares.providedSlots'),
    consumedSlots: arrayOf(raw.consumedSlots, 'toposPlugin.declares.consumedSlots'),
  });
}

function expertPackageMigrationsOf(
  value: unknown,
): readonly PluginExpertPackageMigrationDeclaration[] {
  const name = 'toposPlugin.declares.expertPackageMigrations';
  const migrations = arrayOf(value, name).map((item, index) => {
    const itemName = `${name}[${index}]`;
    const raw = objectOf(item, itemName);
    rejectUnknown(raw, EXPERT_PACKAGE_MIGRATION_KEYS, itemName);
    return Object.freeze({
      id: stringOf(raw.id, `${itemName}.id`),
      entry: packagePathOf(raw.entry, `${itemName}.entry`),
    });
  });
  if (new Set(migrations.map((migration) => migration.id)).size !== migrations.length) {
    return fail(`${name} 的 id 不得重复。`);
  }
  return Object.freeze(migrations);
}

function catalogsOf(value: unknown): readonly PluginCatalogDeclaration[] {
  if (value === undefined) {
    return Object.freeze([]);
  }
  const catalogs = arrayOf(value, 'toposPlugin.declares.catalogs').map((item, index) => {
    const name = `toposPlugin.declares.catalogs[${index}]`;
    const raw = objectOf(item, name);
    rejectUnknown(raw, CATALOG_KEYS, name);
    return Object.freeze({
      id: stringOf(raw.id, `${name}.id`),
      ...(raw.projectionTarget === undefined
        ? {}
        : { projectionTarget: stringOf(raw.projectionTarget, `${name}.projectionTarget`) }),
    });
  });
  if (new Set(catalogs.map(({ id }) => id)).size !== catalogs.length) {
    return fail('toposPlugin.declares.catalogs 的 id 不得重复。');
  }
  return Object.freeze(catalogs);
}

function cliCommandOf(value: unknown, index: number): PluginCliCommandDeclaration {
  const name = `toposPlugin.declares.cliCommands[${index}]`;
  const raw = objectOf(value, name);
  rejectUnknown(raw, CLI_COMMAND_KEYS, name);
  return Object.freeze({
    id: stringOf(raw.id, `${name}.id`),
    title: stringOf(raw.title, `${name}.title`),
    description: stringOf(raw.description, `${name}.description`),
  });
}

function openObject(value: unknown, name: string): Readonly<Record<string, unknown>> | undefined {
  return value === undefined ? undefined : Object.freeze({ ...objectOf(value, name) });
}

/** 解析 package.json 文本；解析阶段不读取文件，也不执行任何插件入口。 */
export function parseToposPluginManifest(text: string): ToposPluginManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return fail('插件包描述不是合法 JSON。', error);
  }
  const pkg = objectOf(parsed, '插件包描述');
  if ('toposKernel' in pkg) {
    return fail('旧字段 toposKernel 已不再接受，请迁移到 toposPlugin。');
  }
  const raw = objectOf(pkg.toposPlugin, 'toposPlugin');
  rejectUnknown(raw, DECLARATION_KEYS, 'toposPlugin');
  const runtime = objectOf(raw.runtime, 'toposPlugin.runtime');
  rejectUnknown(runtime, ['entry'], 'toposPlugin.runtime');
  const annotations = openObject(raw.annotations, 'toposPlugin.annotations');
  const extensions = openObject(raw.extensions, 'toposPlugin.extensions');
  if (extensions !== undefined) {
    rejectUnknown(extensions, ['metadata'], 'toposPlugin.extensions');
  }
  const metadata = openObject(extensions?.metadata, 'toposPlugin.extensions.metadata');
  const migration = migrationOf(raw.migration);
  const compat = parsePluginCompatDeclaration(raw.compat);
  return Object.freeze({
    id: stringOf(pkg.name, 'name'),
    version: stringOf(pkg.version, 'version'),
    protocol: protocolOf(raw.protocol),
    runtime: Object.freeze({ entry: packagePathOf(runtime.entry, 'toposPlugin.runtime.entry') }),
    ...(compat === undefined ? {} : { compat }),
    ...(migration === undefined ? {} : { migration }),
    capability: capabilityOf(raw.capability, stringOf(pkg.name, 'name')),
    declares: contributionsOf(raw.declares),
    ...(annotations === undefined ? {} : { annotations }),
    ...(extensions === undefined
      ? {}
      : { extensions: Object.freeze(metadata === undefined ? {} : { metadata }) }),
  });
}
