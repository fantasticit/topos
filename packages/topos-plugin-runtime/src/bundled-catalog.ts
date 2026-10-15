import path from 'node:path';

import {
  parseToposPluginManifest,
  pluginKeyOf,
  type ToposPluginManifest,
} from '@topos/plugin-contract';

import { resolvePluginGraph } from './dependency-graph.js';

const POLICY_KEYS = ['version', 'profiles'] as const;
const PROFILE_KEYS = ['plugins'] as const;
const SELECTION_KEYS = [
  'package',
  'trusted',
  'removable',
  'nativeCapabilities',
  'nativeCapabilityPolicies',
] as const;
const CATALOG_KEYS = ['version', 'profile', 'entries', 'runtimeDependencies'] as const;
const CATALOG_ENTRY_KEYS = [
  'manifest',
  'packageRoot',
  'digest',
  'pluginKey',
  'policy',
  'dependencyClosure',
] as const;
const MANIFEST_KEYS = [
  'id',
  'version',
  'protocol',
  'runtime',
  'compat',
  'migration',
  'capability',
  'declares',
  'annotations',
  'extensions',
] as const;

export interface PluginDistributionSelection {
  readonly package: string;
  readonly trusted: boolean;
  readonly removable: boolean;
  readonly nativeCapabilities: readonly string[];
  readonly nativeCapabilityPolicies?: Readonly<Record<string, unknown>> | undefined;
}

export interface PluginDistributionProfile {
  readonly plugins: readonly PluginDistributionSelection[];
}

export interface PluginDistributionPolicy {
  readonly version: 1;
  readonly profiles: Readonly<Record<string, PluginDistributionProfile>>;
}

export interface BundledPluginPackage {
  readonly manifest: ToposPluginManifest;
  readonly packageRoot: string;
  readonly digest: string;
}

export interface BundledPluginCatalogEntry extends BundledPluginPackage {
  readonly pluginKey: string;
  readonly policy: Omit<PluginDistributionSelection, 'package'>;
  readonly dependencyClosure: readonly string[];
}

export interface BundledPluginCatalog {
  readonly version: 1;
  readonly profile: string;
  readonly entries: readonly BundledPluginCatalogEntry[];
  readonly runtimeDependencies?: BundledRuntimeDependencies | undefined;
}

export interface BundledRuntimeDependencies {
  readonly root: string;
  readonly digest: string;
}

export class PluginCatalogError extends Error {
  readonly code = 'PLUGIN_CATALOG_INVALID';

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PluginCatalogError';
  }
}

function fail(message: string, cause?: unknown): never {
  throw new PluginCatalogError(message, cause === undefined ? undefined : { cause });
}

function objectOf(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail(`${name} 必须是对象。`);
  }
  return value as Record<string, unknown>;
}

function rejectUnknown(
  value: Readonly<Record<string, unknown>>,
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

function booleanOf(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') {
    return fail(`${name} 必须是布尔值。`);
  }
  return value;
}

function stringArrayOf(value: unknown, name: string): readonly string[] {
  if (!Array.isArray(value)) {
    return fail(`${name} 必须是数组。`);
  }
  return Object.freeze(value.map((item, index) => stringOf(item, `${name}[${index}]`)));
}

function jsonSnapshotOf(value: unknown, name: string): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fail(`${name} 必须是有限 JSON 数字。`);
  }
  if (Array.isArray(value)) {
    return Object.freeze(value.map((item, index) => jsonSnapshotOf(item, `${name}[${index}]`)));
  }
  const raw = objectOf(value, name);
  const prototype = Object.getPrototypeOf(raw);
  if (prototype !== Object.prototype && prototype !== null) {
    return fail(`${name} 必须是普通 JSON 对象。`);
  }
  return Object.freeze(
    Object.fromEntries(
      Object.entries(raw).map(([key, item]) => [key, jsonSnapshotOf(item, `${name}.${key}`)]),
    ),
  );
}

function nativeCapabilityPoliciesOf(
  value: unknown,
  name: string,
): Readonly<Record<string, unknown>> {
  return jsonSnapshotOf(objectOf(value, name), name) as Readonly<Record<string, unknown>>;
}

function packagePathOf(value: unknown, name: string): string {
  const candidate = stringOf(value, name);
  const segments = candidate.split('/');
  if (
    path.isAbsolute(candidate) ||
    candidate.includes('\\') ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    return fail(`${name} 必须是 catalog 根内的相对路径。`);
  }
  return candidate;
}

function selectionOf(value: unknown, name: string): PluginDistributionSelection {
  const raw = objectOf(value, name);
  rejectUnknown(raw, SELECTION_KEYS, name);
  return Object.freeze({
    package: stringOf(raw.package, `${name}.package`),
    trusted: booleanOf(raw.trusted, `${name}.trusted`),
    removable: booleanOf(raw.removable, `${name}.removable`),
    nativeCapabilities: stringArrayOf(raw.nativeCapabilities, `${name}.nativeCapabilities`),
    ...(raw.nativeCapabilityPolicies === undefined
      ? {}
      : {
          nativeCapabilityPolicies: nativeCapabilityPoliciesOf(
            raw.nativeCapabilityPolicies,
            `${name}.nativeCapabilityPolicies`,
          ),
        }),
  });
}

function profileOf(value: unknown, name: string): PluginDistributionProfile {
  const raw = objectOf(value, name);
  rejectUnknown(raw, PROFILE_KEYS, name);
  if (!Array.isArray(raw.plugins)) {
    return fail(`${name}.plugins 必须是数组。`);
  }
  return Object.freeze({
    plugins: Object.freeze(
      raw.plugins.map((selection, index) => selectionOf(selection, `${name}.plugins[${index}]`)),
    ),
  });
}

export function parsePluginDistributionPolicy(text: string): PluginDistributionPolicy {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return fail('插件发行策略不是合法 JSON。', error);
  }
  const raw = objectOf(parsed, '插件发行策略');
  rejectUnknown(raw, POLICY_KEYS, '插件发行策略');
  if (raw.version !== 1) {
    return fail('插件发行策略 version 必须是 1。');
  }
  const profilesRaw = objectOf(raw.profiles, '插件发行策略.profiles');
  const profiles = Object.fromEntries(
    Object.entries(profilesRaw).map(([name, profile]) => [
      stringOf(name, '插件发行策略 profile 名称'),
      profileOf(profile, `插件发行策略.profiles.${name}`),
    ]),
  );
  return Object.freeze({ version: 1, profiles: Object.freeze(profiles) });
}

function dependencyClosureOf(
  manifest: ToposPluginManifest,
  manifests: ReadonlyMap<string, ToposPluginManifest>,
): readonly string[] {
  const found = new Set<string>();
  const pending = [...manifest.capability.dependencies.map((dependency) => dependency.id)];
  while (pending.length > 0) {
    const id = pending.pop();
    if (id === undefined || found.has(id) || !manifests.has(id)) {
      continue;
    }
    found.add(id);
    pending.push(
      ...(manifests.get(id)?.capability.dependencies.map((dependency) => dependency.id) ?? []),
    );
  }
  return Object.freeze([...found].sort());
}

export function generateBundledPluginCatalog(
  policy: PluginDistributionPolicy,
  profileName: string,
  packages: readonly BundledPluginPackage[],
): BundledPluginCatalog {
  const profile = policy.profiles[profileName];
  if (profile === undefined) {
    return fail(`插件发行策略不存在 profile：${profileName}。`);
  }
  const selectionById = new Map<string, PluginDistributionSelection>();
  for (const selection of profile.plugins) {
    if (selectionById.has(selection.package)) {
      fail(`插件发行策略重复选择：${selection.package}。`);
    }
    selectionById.set(selection.package, selection);
  }
  const packageById = new Map<string, BundledPluginPackage>();
  for (const onePackage of packages) {
    if (packageById.has(onePackage.manifest.id)) {
      fail(`候选插件包 id 重复：${onePackage.manifest.id}。`);
    }
    packageById.set(onePackage.manifest.id, onePackage);
  }
  const selected = [...selectionById].map(([id]) => {
    const onePackage = packageById.get(id);
    if (onePackage === undefined) {
      return fail(`发行策略选择的插件包不存在：${id}。`);
    }
    return onePackage;
  });
  const resolution = resolvePluginGraph(selected.map((one) => one.manifest));
  if (resolution.blocked.length > 0) {
    const first = resolution.blocked[0];
    return fail(
      `插件 ${first?.pluginId ?? 'unknown'} 的依赖 ${first?.dependencyId ?? 'unknown'} 无法满足。`,
    );
  }
  const manifests = new Map(selected.map((one) => [one.manifest.id, one.manifest]));
  const entries = resolution.ordered.map((manifest) => {
    const onePackage = packageById.get(manifest.id);
    const selection = selectionById.get(manifest.id);
    if (onePackage === undefined || selection === undefined) {
      return fail(`目录生成时丢失插件：${manifest.id}。`);
    }
    return Object.freeze({
      ...onePackage,
      pluginKey: pluginKeyOf(manifest.id),
      policy: Object.freeze({
        trusted: selection.trusted,
        removable: selection.removable,
        nativeCapabilities: selection.nativeCapabilities,
        ...(selection.nativeCapabilityPolicies === undefined
          ? {}
          : {
              nativeCapabilityPolicies: nativeCapabilityPoliciesOf(
                selection.nativeCapabilityPolicies,
                `${manifest.id}.nativeCapabilityPolicies`,
              ),
            }),
      }),
      dependencyClosure: dependencyClosureOf(manifest, manifests),
    });
  });
  return Object.freeze({ version: 1, profile: profileName, entries: Object.freeze(entries) });
}

function manifestOf(value: unknown, name: string): ToposPluginManifest {
  const raw = objectOf(value, name);
  rejectUnknown(raw, MANIFEST_KEYS, name);
  const protocol = objectOf(raw.protocol, `${name}.protocol`);
  rejectUnknown(protocol, ['major', 'minor'], `${name}.protocol`);
  if (!Number.isSafeInteger(protocol.major) || !Number.isSafeInteger(protocol.minor)) {
    return fail(`${name}.protocol 必须是非负整数版本。`);
  }
  return parseToposPluginManifest(
    JSON.stringify({
      name: stringOf(raw.id, `${name}.id`),
      version: stringOf(raw.version, `${name}.version`),
      toposPlugin: {
        protocol: `${String(protocol.major)}.${String(protocol.minor)}`,
        runtime: raw.runtime,
        ...(raw.compat === undefined ? {} : { compat: raw.compat }),
        ...(raw.migration === undefined ? {} : { migration: raw.migration }),
        capability: raw.capability,
        declares: raw.declares,
        ...(raw.annotations === undefined ? {} : { annotations: raw.annotations }),
        ...(raw.extensions === undefined ? {} : { extensions: raw.extensions }),
      },
    }),
  );
}

function catalogPolicyOf(value: unknown, name: string): BundledPluginCatalogEntry['policy'] {
  const raw = objectOf(value, name);
  rejectUnknown(
    raw,
    ['trusted', 'removable', 'nativeCapabilities', 'nativeCapabilityPolicies'],
    name,
  );
  return Object.freeze({
    trusted: booleanOf(raw.trusted, `${name}.trusted`),
    removable: booleanOf(raw.removable, `${name}.removable`),
    nativeCapabilities: stringArrayOf(raw.nativeCapabilities, `${name}.nativeCapabilities`),
    ...(raw.nativeCapabilityPolicies === undefined
      ? {}
      : {
          nativeCapabilityPolicies: nativeCapabilityPoliciesOf(
            raw.nativeCapabilityPolicies,
            `${name}.nativeCapabilityPolicies`,
          ),
        }),
  });
}

function catalogEntryOf(value: unknown, index: number): BundledPluginCatalogEntry {
  const name = `plugin catalog.entries[${index}]`;
  const raw = objectOf(value, name);
  rejectUnknown(raw, CATALOG_ENTRY_KEYS, name);
  const manifest = manifestOf(raw.manifest, `${name}.manifest`);
  const pluginKey = stringOf(raw.pluginKey, `${name}.pluginKey`);
  if (pluginKey !== pluginKeyOf(manifest.id)) {
    return fail(`${name}.pluginKey 与插件 id 不匹配。`);
  }
  const digest = stringOf(raw.digest, `${name}.digest`);
  if (!/^sha256:[a-f0-9]{64}$/u.test(digest)) {
    return fail(`${name}.digest 必须是 sha256 摘要。`);
  }
  return Object.freeze({
    manifest,
    packageRoot: packagePathOf(raw.packageRoot, `${name}.packageRoot`),
    digest,
    pluginKey,
    policy: catalogPolicyOf(raw.policy, `${name}.policy`),
    dependencyClosure: stringArrayOf(raw.dependencyClosure, `${name}.dependencyClosure`),
  });
}

function runtimeDependenciesOf(value: unknown): BundledRuntimeDependencies | undefined {
  if (value === undefined) {
    return undefined;
  }
  const raw = objectOf(value, 'plugin catalog.runtimeDependencies');
  rejectUnknown(raw, ['root', 'digest'], 'plugin catalog.runtimeDependencies');
  const digest = stringOf(raw.digest, 'plugin catalog.runtimeDependencies.digest');
  if (!/^sha256:[a-f0-9]{64}$/u.test(digest)) {
    return fail('plugin catalog.runtimeDependencies.digest 必须是 sha256 摘要。');
  }
  return Object.freeze({
    root: packagePathOf(raw.root, 'plugin catalog.runtimeDependencies.root'),
    digest,
  });
}

export function parseBundledPluginCatalog(text: string): BundledPluginCatalog {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return fail('plugin catalog 不是合法 JSON。', error);
  }
  const raw = objectOf(parsed, 'plugin catalog');
  rejectUnknown(raw, CATALOG_KEYS, 'plugin catalog');
  if (raw.version !== 1) {
    return fail('plugin catalog version 必须是 1。');
  }
  if (!Array.isArray(raw.entries)) {
    return fail('plugin catalog.entries 必须是数组。');
  }
  const entries = Object.freeze(raw.entries.map(catalogEntryOf));
  const ids = entries.map((entry) => entry.manifest.id);
  if (new Set(ids).size !== ids.length) {
    return fail('plugin catalog 含重复插件 id。');
  }
  const runtimeDependencies = runtimeDependenciesOf(raw.runtimeDependencies);
  return Object.freeze({
    version: 1,
    profile: stringOf(raw.profile, 'plugin catalog.profile'),
    entries,
    ...(runtimeDependencies === undefined ? {} : { runtimeDependencies }),
  });
}
