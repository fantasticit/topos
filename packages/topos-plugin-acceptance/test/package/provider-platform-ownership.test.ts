import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';
import { requiredPluginDependencyClosure } from '@topos/plugin-runtime';

import { capabilityBlocksFromManifests, capabilityEnabledSet } from '@/host-capabilities.js';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const PACKAGES_ROOT = path.join(WORKSPACE_ROOT, 'packages');
const DISTRIBUTION_POLICY = path.join(WORKSPACE_ROOT, 'distribution', 'topos-plugin-bundles.json');
const PROTECTED_PACKAGES = [
  'topos-core',
  'topos-host',
  'topos-app',
  'topos-cli',
  'topos-desktop',
  'topos-plugin-contract',
  'topos-plugin-runtime',
  'topos-plugin-node-api',
  'topos-plugin-ui-api',
  'topos-ui',
] as const;
const MCP_PRESENTATION_COMPATIBILITY_FILES = new Set([
  'packages/topos-app/test/features/external-agent/model/execution-log.test.ts',
]);
const TEXT_EXTENSIONS = new Set([
  '.cjs',
  '.css',
  '.html',
  '.js',
  '.json',
  '.md',
  '.mjs',
  '.rs',
  '.toml',
  '.ts',
  '.tsx',
  '.yaml',
  '.yml',
]);
const IGNORED_DIRECTORIES = new Set([
  'binaries',
  'coverage',
  'dist',
  'node_modules',
  'plugin-catalog',
  'sidecar',
  'target',
]);

interface DistributionPolicy {
  readonly profiles: Readonly<
    Record<string, { readonly plugins: readonly { readonly package: string }[] }>
  >;
}

interface ManifestRecord {
  readonly directory: string;
  readonly manifest: ToposPluginManifest;
}

function packageDependenciesOf(record: ManifestRecord): Readonly<Record<string, string>> {
  const document = JSON.parse(
    readFileSync(path.join(PACKAGES_ROOT, record.directory, 'package.json'), 'utf8'),
  ) as { readonly dependencies?: Readonly<Record<string, string>> };
  return document.dependencies ?? {};
}

function textFilesIn(root: string): readonly string[] {
  const files: string[] = [];
  const pending = [root];
  while (pending.length > 0) {
    const directory = pending.pop();
    if (directory === undefined) {
      continue;
    }
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory() && !IGNORED_DIRECTORIES.has(entry.name)) {
        pending.push(target);
      } else if (entry.isFile() && TEXT_EXTENSIONS.has(path.extname(entry.name))) {
        files.push(target);
      }
    }
  }
  return files;
}

function workspaceManifests(): readonly ManifestRecord[] {
  return readdirSync(PACKAGES_ROOT, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory()) {
      return [];
    }
    const packageFile = path.join(PACKAGES_ROOT, entry.name, 'package.json');
    if (!existsSync(packageFile)) {
      return [];
    }
    const text = readFileSync(packageFile, 'utf8');
    const packageJson = JSON.parse(text) as Readonly<Record<string, unknown>>;
    if (typeof packageJson.toposPlugin !== 'object' || packageJson.toposPlugin === null) {
      return [];
    }
    return [{ directory: entry.name, manifest: parseToposPluginManifest(text) }];
  });
}

function distributedManifests(records: readonly ManifestRecord[]): readonly ManifestRecord[] {
  const byId = new Map(records.map((record) => [record.manifest.id, record]));
  const policy = JSON.parse(readFileSync(DISTRIBUTION_POLICY, 'utf8')) as DistributionPolicy;
  return [
    ...new Set(
      Object.values(policy.profiles).flatMap((profile) =>
        profile.plugins.map((selection) => selection.package),
      ),
    ),
  ].map((packageName) => {
    const record = byId.get(packageName);
    if (record === undefined) {
      throw new Error(`发行策略引用了不存在的插件 manifest：${packageName}。`);
    }
    return record;
  });
}

function contributionIds(values: readonly unknown[]): readonly string[] {
  return values.flatMap((value) => {
    if (typeof value === 'string') {
      return [value];
    }
    if (typeof value !== 'object' || value === null) {
      return [];
    }
    const record = value as Readonly<Record<string, unknown>>;
    return [record.id, record.key].filter((field): field is string => typeof field === 'string');
  });
}

function providerRecords(records: readonly ManifestRecord[]): readonly ManifestRecord[] {
  const connectorSlots = new Set(
    records.flatMap(({ manifest }) =>
      contributionIds(manifest.declares.providedSlots).filter((id) => id.endsWith('.connectors')),
    ),
  );
  return records.filter(({ manifest }) =>
    contributionIds(manifest.declares.consumedSlots).some((id) => connectorSlots.has(id)),
  );
}

interface ProviderSlotDependency {
  readonly owner: ToposPluginManifest;
  readonly provider: ManifestRecord;
  readonly required: boolean;
}

function providerSlotDependencies(
  records: readonly ManifestRecord[],
): readonly ProviderSlotDependency[] {
  const owners = new Map<string, ToposPluginManifest>();
  for (const { manifest } of records) {
    for (const slot of contributionIds(manifest.declares.providedSlots)) {
      owners.set(slot, manifest);
    }
  }
  return records.flatMap((provider) =>
    contributionIds(provider.manifest.declares.consumedSlots).flatMap((slot) => {
      const owner = owners.get(slot);
      if (owner === undefined) {
        return [];
      }
      const dependency = provider.manifest.capability.dependencies.find(
        (candidate) => candidate.id === owner.id,
      );
      if (dependency === undefined) {
        throw new Error(`provider ${provider.manifest.id} 未声明 slot owner ${owner.id} 依赖。`);
      }
      return [{ owner, provider, required: dependency.required }];
    }),
  );
}

function providerIdentifiers(records: readonly ManifestRecord[]): readonly string[] {
  const identifiers = new Set<string>();
  for (const { manifest } of records) {
    identifiers.add(manifest.id);
    identifiers.add(manifest.capability.key);
    const declarations: readonly (readonly unknown[])[] = [
      manifest.capability.modelSlots,
      manifest.declares.tools,
      manifest.declares.prompts,
      manifest.declares.controls,
      manifest.declares.surfaces,
      manifest.declares.appActions,
      manifest.declares.catalogs ?? [],
      manifest.declares.cliCommands ?? [],
      manifest.declares.diagnostics ?? [],
      manifest.declares.events,
      manifest.declares.interceptors,
      manifest.declares.inputTransforms ?? [],
      manifest.declares.runs ?? [],
      manifest.declares.expertPackageMigrations ?? [],
      manifest.declares.expertPackageProjections ?? [],
      manifest.declares.sessionProjections ?? [],
      manifest.declares.sessionPolicies ?? [],
      manifest.declares.backgroundServices,
      manifest.declares.providedSlots,
      manifest.declares.consumedSlots,
    ];
    declarations.flatMap(contributionIds).forEach((identifier) => identifiers.add(identifier));
  }
  return [...identifiers].sort();
}

function leaksIn(
  roots: readonly string[],
  identifiers: readonly string[],
): readonly { readonly file: string; readonly identifier: string }[] {
  return roots.flatMap((root) =>
    textFilesIn(path.join(WORKSPACE_ROOT, root)).flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      return identifiers
        .filter((identifier) => text.includes(identifier))
        .map((identifier) => ({ file: path.relative(WORKSPACE_ROOT, file), identifier }));
    }),
  );
}

function platformLeaks(identifiers: readonly string[]) {
  return leaksIn(
    PROTECTED_PACKAGES.map((directory) => `packages/${directory}`),
    identifiers,
  );
}

function syntheticManifest(
  id: string,
  declares: Readonly<Record<string, unknown>>,
): ToposPluginManifest {
  return parseToposPluginManifest(
    JSON.stringify({
      name: id,
      version: '0.0.1',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: `${id}.capability`,
          title: '合成能力',
          description: '只用于验证未来 provider 的派生边界。',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [{ key: `${id}.model` }],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
          ...declares,
        },
      },
    }),
  );
}

describe('provider 的平台零侵入门禁', () => {
  it('扫描所有发行 profile，并按真实 manifest id 映射而不是猜目录名', () => {
    const records = workspaceManifests();
    const distributed = distributedManifests(records);

    expect(distributed.length).toBeGreaterThan(0);
    expect(new Set(distributed.map(({ manifest }) => manifest.id)).size).toBe(distributed.length);
  });

  it('所有 workspace provider 的 manifest 稳定标识不回流五平台、四 API 与共享 UI', () => {
    const providers = providerRecords(workspaceManifests());

    expect(providers.length).toBeGreaterThanOrEqual(8);
    expect(platformLeaks(providerIdentifiers(providers))).toEqual([]);
  });

  it('required slot owner 同时进入 provider 的运行依赖，能力状态与装载闭包保持一致', () => {
    const distributed = distributedManifests(workspaceManifests());
    const manifests = distributed.map(({ manifest }) => manifest);
    const relations = providerSlotDependencies(distributed).filter((relation) => relation.required);
    const missing = relations.flatMap(({ owner, provider }) =>
      provider.manifest.capability.requires.includes(owner.id)
        ? []
        : [`${provider.manifest.id} -> ${owner.id}`],
    );

    expect(relations.length).toBeGreaterThanOrEqual(8);
    expect(missing).toEqual([]);
    for (const { owner, provider } of relations) {
      expect(packageDependenciesOf(provider)[owner.id]).toBe('workspace:*');
    }

    const blocks = capabilityBlocksFromManifests(manifests);
    for (const owner of new Set(relations.map((relation) => relation.owner))) {
      const dependents = relations.filter((relation) => relation.owner.id === owner.id);
      const enabledCapabilities = capabilityEnabledSet({
        blocks,
        env: {},
        disabled: new Set([owner.capability.key]),
      });
      const requested = new Set(
        manifests
          .filter((manifest) => enabledCapabilities.has(manifest.capability.key))
          .map((manifest) => manifest.id),
      );
      const runnable = requiredPluginDependencyClosure(manifests, requested);

      for (const { provider } of dependents) {
        expect(requested.has(provider.manifest.id)).toBe(false);
        expect(runnable.has(provider.manifest.id)).toBe(requested.has(provider.manifest.id));
      }
    }
  });

  it('optional slot owner 不会被误写成 provider 的运行依赖', () => {
    const distributed = distributedManifests(workspaceManifests());
    const manifests = distributed.map(({ manifest }) => manifest);
    const optional = providerSlotDependencies(distributed).filter((relation) => !relation.required);
    const blocks = capabilityBlocksFromManifests(manifests);

    expect(optional.length).toBeGreaterThan(0);
    for (const { owner, provider } of optional) {
      expect(packageDependenciesOf(provider)[owner.id]).toBe('workspace:*');
      expect(provider.manifest.capability.requires).not.toContain(owner.id);
      const enabledCapabilities = capabilityEnabledSet({
        blocks,
        env: {},
        disabled: new Set([owner.capability.key]),
      });
      const requested = new Set(
        manifests
          .filter((manifest) => enabledCapabilities.has(manifest.capability.key))
          .map((manifest) => manifest.id),
      );

      expect(requested.has(provider.manifest.id)).toBe(true);
      expect(requiredPluginDependencyClosure(manifests, requested).has(provider.manifest.id)).toBe(
        true,
      );
    }
  });

  /**
   * 静态门禁能审计的边界是仓库内全部可安装 manifest，不只是当前随包集合；因此新增包
   * 在进入任一发行 profile 之前也会被发现。仓库外动态安装包没有可供本测试扫描的源码，
   * 其边界由同一个 manifest parser 与运行时 slot materialization 校验，而不是在这里列名单。
   */
  it('未来 provider 即使尚未进入发行 profile，也会由 connector slot 关系自动进入门禁', () => {
    const slot = '@fixture/connector-owner.connectors';
    const owner = syntheticManifest('@fixture/connector-owner', {
      providedSlots: [{ id: slot }],
    });
    const provider = syntheticManifest('@fixture/future-provider', {
      tools: [{ id: 'fixture_future_search' }],
      controls: ['fixture.future.configure'],
      surfaces: [
        {
          id: 'fixture-future-settings',
          title: '未来连接器设置',
          icon: 'plug',
          slot: 'settings',
          layout: 'panel',
          entry: 'dist/surface.html',
          lifecycle: 'management',
        },
      ],
      consumedSlots: [{ id: slot }],
    });
    const providers = providerRecords([
      { directory: 'owner', manifest: owner },
      { directory: 'future-provider', manifest: provider },
    ]);

    expect(providers.map(({ manifest }) => manifest.id)).toEqual(['@fixture/future-provider']);
    expect(providerIdentifiers(providers)).toEqual(
      expect.arrayContaining([
        '@fixture/future-provider',
        '@fixture/future-provider.capability',
        '@fixture/future-provider.model',
        'fixture_future_search',
        'fixture.future.configure',
        'fixture-future-settings',
        slot,
      ]),
    );
  });

  it('MCP 动态工具展示在 owner descriptor 落地前只允许留在现有兼容展示面', () => {
    const leaks = leaksIn(['packages/topos-app', 'packages/topos-ui'], ['mcp__']).filter(
      ({ file }) => !MCP_PRESENTATION_COMPATIBILITY_FILES.has(file),
    );

    expect(leaks).toEqual([]);
    expect(platformLeaks(['migrateCliMcpApprovals'])).toEqual([]);
  });
});
