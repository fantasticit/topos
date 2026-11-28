import {
  parseConnectionDeclaration,
  assertConnectionControlOwnership,
} from './connection-declaration.js';
import {
  type PluginCapabilityDeclaration,
  type PluginCatalogDeclaration,
  type PluginCliCommandDeclaration,
  type PluginContributionDeclarations,
  type PluginDependencyDeclaration,
  type PluginExpertDeclaration,
  type PluginExpertPackageMigrationDeclaration,
  type PluginProtocolVersion,
  type ToposPluginManifest,
} from './types.js';
import { parseDerivedSessionDeclarations } from './derived-session-declaration.js';
import { parseBrandIconDeclarations } from './brand-icon-declaration.js';
import { parseFileSourceDeclarations } from './file-source-declaration.js';
import { parseMentionSourceDeclarations } from './mention-source-declaration.js';
import { parseReadinessDeclaration } from './readiness-declaration.js';
import { parseMetricDeclarations } from './metric-declaration.js';
import { parsePeerOnlyControls } from './peer-only-control-declaration.js';
import {
  DECLARATION_KEYS,
  arrayOf,
  fail,
  memberOf,
  objectOf,
  packagePathOf,
  rejectUnknown,
  stringOf,
} from './manifest-fields.js';
import { parseDeferredDeclarations } from './deferred-declaration.js';
import { parseInternalTermsDeclarations } from './internal-terms-declaration.js';
import { storageDeclarationsOf } from './storage-maintenance-declaration.js';
import { surfacesOf } from './surface-declaration.js';
import { parsePluginMigrationDeclaration } from './migration-declaration.js';
import { parseProcessCapabilityRequests } from './process-capability.js';
import { parseToolDeclarations } from './tool-declaration.js';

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
  'peerOnlyControls',
  'topics',
  'surfaces',
  'appActions',
  'catalogs',
  'cliCommands',
  'diagnostics',
  'events',
  'interceptors',
  'inputTransforms',
  'runs',
  'lifecycles',
  'experts',
  'expertPackageMigrations',
  'expertPackageProjections',
  'sessionProjections',
  'sessionPolicies',
  'derivedSessions',
  'metrics',
  'fileSources',
  'previewProviders',
  'mentionSources',
  'brandIcons',
  'readiness',
  'sessionInputs',
  'summonProviders',
  'backgroundServices',
  'providedSlots',
  'consumedSlots',
  'storage',
  'storageMaintenance',
  'internalTerms',
  'deferred',
] as const;
const CLI_COMMAND_KEYS = ['id', 'title', 'description'] as const;
const CATALOG_KEYS = ['id', 'projectionTarget'] as const;
const EXPERT_KEYS = ['id'] as const;
const EXPERT_PACKAGE_MIGRATION_KEYS = ['id', 'entry'] as const;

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

/**
 * 声明式内部信息（`storage` / `internalTerms`）引入的最低协议次版本。随仓插件的最高次版本是 1.7，
 * 故取 1.8。运行期协商只比主版本，旧平台读到新键靠 `rejectUnknown` 拒收并指出字段路径（与此前每个
 * 次版本新增键的既有行为一致）；这里补的是反方向：用了新键却声称旧版本的清单当场报错。
 */
export const DECLARED_INTERNALS_MIN_PROTOCOL: PluginProtocolVersion = Object.freeze({
  major: 1,
  minor: 8,
});

/** 品牌图标声明（`brandIcons`）引入的最低协议次版本：只加不改，抬次版本。 */
export const BRAND_ICONS_MIN_PROTOCOL: PluginProtocolVersion = Object.freeze({
  major: 1,
  minor: 9,
});

/** 延迟加载声明（`deferred`）引入的最低协议次版本。 */
export const DEFERRED_MIN_PROTOCOL: PluginProtocolVersion = Object.freeze({
  major: 1,
  minor: 10,
});

function below(protocol: PluginProtocolVersion, floor: PluginProtocolVersion): boolean {
  return (
    protocol.major < floor.major || (protocol.major === floor.major && protocol.minor < floor.minor)
  );
}

function assertProtocolCoversDeclares(
  protocol: PluginProtocolVersion,
  declares: PluginContributionDeclarations,
): void {
  const used = declares.storage !== undefined || declares.internalTerms !== undefined;
  const { major, minor } = DECLARED_INTERNALS_MIN_PROTOCOL;
  if (used && (protocol.major < major || (protocol.major === major && protocol.minor < minor))) {
    fail(
      `toposPlugin.declares.storage / internalTerms 需要 toposPlugin.protocol 至少为 ${String(major)}.${String(minor)}。`,
    );
  }
  const icons = BRAND_ICONS_MIN_PROTOCOL;
  if (
    declares.brandIcons !== undefined &&
    (protocol.major < icons.major ||
      (protocol.major === icons.major && protocol.minor < icons.minor))
  ) {
    fail(
      `toposPlugin.declares.brandIcons 需要 toposPlugin.protocol 至少为 ${String(icons.major)}.${String(icons.minor)}。`,
    );
  }
  if (declares.deferred !== undefined && below(protocol, DEFERRED_MIN_PROTOCOL)) {
    fail(
      `toposPlugin.declares.deferred 需要 toposPlugin.protocol 至少为 ${String(DEFERRED_MIN_PROTOCOL.major)}.${String(DEFERRED_MIN_PROTOCOL.minor)}。`,
    );
  }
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
  const declarations = sourceDeclarationsOf(raw);
  const peerOnlyControls =
    raw.peerOnlyControls === undefined
      ? undefined
      : parsePeerOnlyControls(
          raw.peerOnlyControls,
          declarations.controls,
          declarations.fileSources,
          declarations.mentionSources,
        );
  if (
    peerOnlyControls === undefined &&
    raw.readiness === undefined &&
    raw.brandIcons === undefined &&
    raw.deferred === undefined
  ) {
    return declarations;
  }
  return Object.freeze({
    ...declarations,
    ...(raw.deferred === undefined
      ? {}
      : {
          deferred: parseDeferredDeclarations(
            raw.deferred,
            declarations.tools.map((tool) => tool.id),
          ),
        }),
    ...(peerOnlyControls === undefined ? {} : { peerOnlyControls }),
    ...(raw.brandIcons === undefined
      ? {}
      : { brandIcons: parseBrandIconDeclarations(raw.brandIcons) }),
    ...(raw.readiness === undefined
      ? {}
      : {
          readiness: parseReadinessDeclaration(
            raw.readiness,
            declarations.controls,
            peerOnlyControls,
          ),
        }),
  });
}

function sourceDeclarationsOf(raw: Record<string, unknown>): PluginContributionDeclarations {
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
    ...(raw.experts === undefined ? {} : { experts: expertsOf(raw.experts) }),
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
    ...(raw.derivedSessions === undefined
      ? {}
      : { derivedSessions: parseDerivedSessionDeclarations(raw.derivedSessions) }),
    ...(raw.metrics === undefined ? {} : { metrics: parseMetricDeclarations(raw.metrics) }),
    ...storageDeclarationsOf(raw),
    ...(raw.internalTerms === undefined
      ? {}
      : { internalTerms: parseInternalTermsDeclarations(raw.internalTerms) }),
    ...previewProvidersFieldOf(raw.previewProviders),
    ...fileSourcesFieldOf(raw),
    ...(raw.mentionSources === undefined
      ? {}
      : {
          mentionSources: parseMentionSourceDeclarations(
            raw.mentionSources,
            stringArrayOf(raw.controls, 'toposPlugin.declares.controls'),
          ),
        }),
    ...(raw.sessionInputs === undefined
      ? {}
      : { sessionInputs: arrayOf(raw.sessionInputs, 'toposPlugin.declares.sessionInputs') }),
    ...(raw.summonProviders === undefined
      ? {}
      : {
          summonProviders: arrayOf(raw.summonProviders, 'toposPlugin.declares.summonProviders'),
        }),
    backgroundServices: arrayOf(raw.backgroundServices, 'toposPlugin.declares.backgroundServices'),
    providedSlots: arrayOf(raw.providedSlots, 'toposPlugin.declares.providedSlots'),
    consumedSlots: arrayOf(raw.consumedSlots, 'toposPlugin.declares.consumedSlots'),
  });
}

function previewProvidersOf(value: unknown): readonly { readonly id: string }[] {
  const name = 'toposPlugin.declares.previewProviders';
  const providers = arrayOf(value, name).map((item, index) => {
    const itemName = `${name}[${String(index)}]`;
    const entry = objectOf(item, itemName);
    rejectUnknown(entry, ['id'], itemName);
    return Object.freeze({ id: stringOf(entry.id, `${itemName}.id`) });
  });
  if (new Set(providers.map(({ id }) => id)).size !== providers.length) {
    return fail(`${name} 的 id 不得重复。`);
  }
  return Object.freeze(providers);
}

function previewProvidersFieldOf(value: unknown) {
  return value === undefined ? {} : { previewProviders: previewProvidersOf(value) };
}

function fileSourcesFieldOf(raw: Record<string, unknown>) {
  if (raw.fileSources === undefined) {
    return {};
  }
  return {
    fileSources: parseFileSourceDeclarations(
      raw.fileSources,
      stringArrayOf(raw.controls, 'toposPlugin.declares.controls'),
      surfacesOf(raw.surfaces)
        .filter((surface) => surface.slot === 'route')
        .map((surface) => surface.id),
    ),
  };
}

function expertsOf(value: unknown): readonly PluginExpertDeclaration[] {
  const name = 'toposPlugin.declares.experts';
  const experts = arrayOf(value, name).map((item, index) => {
    const itemName = `${name}[${index}]`;
    const raw = objectOf(item, itemName);
    rejectUnknown(raw, EXPERT_KEYS, itemName);
    return Object.freeze({ id: stringOf(raw.id, `${itemName}.id`) });
  });
  if (new Set(experts.map(({ id }) => id)).size !== experts.length) {
    return fail(`${name} 的 id 不得重复。`);
  }
  return Object.freeze(experts);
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
  rejectUnknown(runtime, ['entry', 'nativeCapabilities'], 'toposPlugin.runtime');
  const annotations = openObject(raw.annotations, 'toposPlugin.annotations');
  const extensions = openObject(raw.extensions, 'toposPlugin.extensions');
  if (extensions !== undefined) {
    rejectUnknown(extensions, ['metadata'], 'toposPlugin.extensions');
  }
  const metadata = openObject(extensions?.metadata, 'toposPlugin.extensions.metadata');
  const protocol = protocolOf(raw.protocol);
  const declares = contributionsOf(raw.declares);
  assertConnectionControlOwnership(declares.controls);
  assertProtocolCoversDeclares(protocol, declares);
  const migration = parsePluginMigrationDeclaration(raw.migration);
  const nativeCapabilities = parseProcessCapabilityRequests(runtime.nativeCapabilities);
  return Object.freeze({
    connection: parseConnectionDeclaration(raw.connection),
    id: stringOf(pkg.name, 'name'),
    version: stringOf(pkg.version, 'version'),
    protocol,
    runtime: Object.freeze({
      entry: packagePathOf(runtime.entry, 'toposPlugin.runtime.entry'),
      ...(runtime.nativeCapabilities === undefined ? {} : { nativeCapabilities }),
    }),
    ...(migration === undefined ? {} : { migration }),
    capability: capabilityOf(raw.capability, stringOf(pkg.name, 'name')),
    declares,
    ...(annotations === undefined ? {} : { annotations }),
    ...(extensions === undefined
      ? {}
      : { extensions: Object.freeze(metadata === undefined ? {} : { metadata }) }),
  });
}
