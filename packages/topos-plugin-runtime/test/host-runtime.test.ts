import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  pluginPackageDigest,
  startFilesystemPluginRuntimeHost,
  startPluginRuntimeHost,
  materializeExpertPackageManifest,
  type BundledPluginCatalog,
} from '@/index.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map(async (root) => rm(root, { recursive: true, force: true })),
  );
});

function emptyCatalog(): BundledPluginCatalog {
  return { version: 1, profile: 'fixture', entries: [] };
}

async function bundledFixture(
  options: {
    readonly failSecondActivation?: boolean;
    readonly failSecondLoad?: boolean;
  } = {},
): Promise<{
  readonly root: string;
  readonly catalog: BundledPluginCatalog;
  readonly importModule?: (entryPath: string) => Promise<unknown>;
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-runtime-host-'));
  roots.push(root);
  const packageRoot = path.join(root, 'packages', 'fixture');
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await writeFile(
    path.join(packageRoot, 'dist', 'plugin.js'),
    options.failSecondActivation === true
      ? "let activations = 0; export function activate(registrar) { activations += 1; if (activations === 2) throw new Error('SECOND_ACTIVATION_FAILED'); registrar.register('control', 'ping', { api: 'topos.platform-control.v1', methods: ['ping'], handle: async () => null }); registrar.register('surface', 'fixture-route', {}); }\n"
      : "export function activate(registrar) { registrar.register('control', 'ping', { api: 'topos.platform-control.v1', methods: ['ping'], handle: async () => null }); registrar.register('surface', 'fixture-route', {}); }\n",
  );
  await writeFile(
    path.join(packageRoot, 'dist', 'migrate.js'),
    "export function migrate(input) { return { writes: [{ target: { locator: 'doc:config.json', selector: '/extensions/fixture' }, value: input.sources.legacy }], secretWrites: [], cleanup: [] }; }\n",
  );
  await writeFile(
    path.join(packageRoot, 'dist', 'expert-compat.js'),
    "export function migrate(_source, text) { return text.replace('legacy-field', 'current-field'); }\n",
  );
  const manifest = {
    id: '@fixture/runtime-host',
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    migration: {
      entry: 'dist/migrate.js',
      legacySources: [
        { id: 'legacy', locator: 'doc:config.json', selectors: ['/legacy'], required: true },
      ],
      targets: [{ locator: 'doc:config.json', selectors: ['/extensions/fixture'] }],
    },
    capability: {
      key: 'runtime-host',
      title: '运行时夹具',
      description: '验证通用 host。',
      defaultEnabled: true,
      dependencies: [],
      requires: [],
      modelSlots: [],
    },
    declares: {
      tools: [],
      prompts: [],
      controls: ['ping'],
      surfaces: [
        {
          id: 'fixture-route',
          title: '夹具页面',
          icon: 'puzzle',
          slot: 'route',
          layout: 'workspace',
          entry: 'dist/surface.html',
          lifecycle: 'runtime',
        },
      ],
      appActions: [],
      events: [],
      interceptors: [],
      expertPackageMigrations: [{ id: 'legacy-expert', entry: 'dist/expert-compat.js' }],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  } as const;
  let pluginLoads = 0;
  return {
    root,
    catalog: {
      version: 1,
      profile: 'fixture',
      entries: [
        {
          manifest,
          packageRoot: 'packages/fixture',
          digest: await pluginPackageDigest(packageRoot),
          pluginKey: 'fixture',
          policy: { trusted: true, removable: false, nativeCapabilities: [] },
          dependencyClosure: [],
        },
      ],
    },
    ...(options.failSecondLoad === true
      ? {
          async importModule(entryPath: string): Promise<unknown> {
            if (entryPath.endsWith('/dist/plugin.js')) {
              pluginLoads += 1;
              if (pluginLoads === 2) {
                throw new Error('SECOND_LOAD_FAILED');
              }
            }
            return import(pathToFileURL(entryPath).href);
          },
        }
      : {}),
  };
}

async function dependencyFixture(): Promise<{
  readonly root: string;
  readonly catalog: BundledPluginCatalog;
  readonly ids: {
    readonly provider: string;
    readonly optional: string;
    readonly required: string;
  };
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-runtime-dependencies-'));
  roots.push(root);
  const ids = {
    provider: '@fixture/provider',
    optional: '@fixture/optional-consumer',
    required: '@fixture/required-consumer',
  } as const;
  const specifications = [
    { id: ids.provider, dependencies: [] },
    {
      id: ids.optional,
      dependencies: [{ id: ids.provider, range: '^1.0.0', required: false }],
    },
    {
      id: ids.required,
      dependencies: [{ id: ids.provider, range: '^1.0.0', required: true }],
    },
  ] as const;
  const entries: BundledPluginCatalog['entries'][number][] = [];
  for (const specification of specifications) {
    const key = specification.id.slice('@fixture/'.length);
    const packageRoot = path.join(root, 'packages', key);
    await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
    await writeFile(path.join(packageRoot, 'dist', 'plugin.js'), 'export function activate() {}\n');
    const manifest = {
      id: specification.id,
      version: '1.0.0',
      protocol: { major: 1, minor: 0 },
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key,
        title: key,
        description: key,
        defaultEnabled: true,
        dependencies: specification.dependencies,
        requires: [],
        modelSlots: [],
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
      },
    } as const;
    entries.push({
      manifest,
      packageRoot: `packages/${key}`,
      digest: await pluginPackageDigest(packageRoot),
      pluginKey: key,
      policy: { trusted: true, removable: false, nativeCapabilities: [] },
      dependencyClosure: specification.dependencies.map((dependency) => dependency.id),
    });
  }
  return { root, catalog: { version: 1, profile: 'fixture', entries }, ids };
}

describe('通用插件 host runtime', () => {
  it('空 catalog 无需解析任何具体插件即可启动和停止', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-empty-catalog-'));
    roots.push(root);

    const runtime = await startPluginRuntimeHost({ bundled: { catalog: emptyCatalog(), root } });

    expect(runtime.outcomes).toEqual([]);
    expect(runtime.registry.list()).toEqual([]);
    expect(runtime.diagnostics).toEqual([]);
    await runtime.revoke();
  });

  it('文件系统入口只读取 catalog 根即可启动空运行时', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-filesystem-host-'));
    roots.push(root);
    await writeFile(path.join(root, 'plugin-catalog.json'), JSON.stringify(emptyCatalog()));

    const runtime = await startFilesystemPluginRuntimeHost({ bundledRoot: root });

    expect(runtime.outcomes).toEqual([]);
    await runtime.revoke();
  });

  it('延后激活：发现完不执行插件代码，稍后经启用集合激活', async () => {
    const fixture = await bundledFixture();
    const lines: string[] = [];

    const runtime = await startPluginRuntimeHost({
      bundled: fixture,
      deferActivation: true,
      onStartupTrace: (line) => lines.push(line),
    });

    const ids = runtime.catalog.map((entry) => entry.manifest.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(runtime.catalog.map((entry) => entry.state)).toEqual(ids.map(() => 'activating'));
    expect(runtime.registry.list('control')).toEqual([]);

    await runtime.setEnabledPluginIds(new Set(ids));

    expect(runtime.snapshot().catalog.map((entry) => entry.state)).toEqual(ids.map(() => 'active'));
    expect(lines.some((line) => line.includes('激活完成'))).toBe(true);
    await runtime.revoke();
  });

  it('文件系统入口把启动诊断交给组合根', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-filesystem-host-'));
    roots.push(root);
    await writeFile(path.join(root, 'plugin-catalog.json'), JSON.stringify(emptyCatalog()));
    const lines: string[] = [];

    const runtime = await startFilesystemPluginRuntimeHost({
      bundledRoot: root,
      onStartupTrace: (line) => lines.push(line),
    });

    expect(lines).toEqual([expect.stringMatching(/候选 0 个，拒绝 0 个/)]);
    await runtime.revoke();
  });

  it('从 catalog 激活 synthetic 插件并在停止时回收贡献', async () => {
    const fixture = await bundledFixture();

    const runtime = await startPluginRuntimeHost({ bundled: fixture });

    expect(runtime.outcomes).toEqual([
      {
        pluginId: '@fixture/runtime-host',
        state: 'active',
        contributionKeys: ['control:ping', 'surface:fixture-route'],
      },
    ]);
    expect(runtime.catalog).toEqual([
      expect.objectContaining({
        manifest: fixture.catalog.entries[0]?.manifest,
        source: 'bundled',
        digest: fixture.catalog.entries[0]?.digest,
        state: 'active',
      }),
    ]);
    expect(runtime.registry.list('control')).toEqual([
      expect.objectContaining({
        id: 'ping',
        value: expect.objectContaining({ api: 'topos.platform-control.v1', methods: ['ping'] }),
      }),
    ]);
    expect(runtime.registry.activePlugins()).toEqual([
      expect.objectContaining({ id: '@fixture/runtime-host', generation: 1 }),
    ]);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    runtime.registry.onDrain(() => held);
    const revoking = runtime.revoke();
    expect(runtime.revoke()).toBe(revoking);
    expect(runtime.catalog[0]?.state).toBe('draining');
    release();
    await revoking;
    expect(runtime.catalog[0]?.state).toBe('disabled');
    expect(runtime.registry.list()).toEqual([]);
  });

  it('目录保留未启用插件的 manifest，但不执行它的入口', async () => {
    const fixture = await bundledFixture();

    const runtime = await startPluginRuntimeHost({
      bundled: fixture,
      enabled: () => false,
    });

    expect(runtime.outcomes).toEqual([]);
    expect(runtime.catalog).toEqual([
      expect.objectContaining({
        manifest: fixture.catalog.entries[0]?.manifest,
        source: 'bundled',
        state: 'disabled',
      }),
    ]);
    expect(runtime.registry.list()).toEqual([
      expect.objectContaining({ kind: 'expert-package-migration', id: 'legacy-expert' }),
    ]);
    expect(runtime.registry.activePlugins()).toEqual([]);
    expect(runtime.registry.manifests()).toEqual([fixture.catalog.entries[0]?.manifest]);
    await expect(
      materializeExpertPackageManifest(runtime.registry, {
        source: '/tmp/expert.json',
        text: '{"legacy-field":true}',
      }),
    ).resolves.toBe('{"current-field":true}');
    const migration = await runtime.catalog[0]?.loadMigration?.();
    expect(await migration?.migrate({ sources: { legacy: { enabled: true } } })).toEqual({
      writes: [
        {
          target: { locator: 'doc:config.json', selector: '/extensions/fixture' },
          value: { enabled: true },
        },
      ],
      secretWrites: [],
      cleanup: [],
    });
    await runtime.revoke();
    expect(runtime.registry.manifests()).toEqual([fixture.catalog.entries[0]?.manifest]);
  });

  it('能力开关排空旧 generation，重新启用时注册全新的 generation', async () => {
    const fixture = await bundledFixture();
    const runtime = await startPluginRuntimeHost({ bundled: fixture });
    const pluginId = '@fixture/runtime-host';

    expect(runtime.registry.list('control')[0]?.plugin.generation).toBe(1);
    await runtime.setEnabledPluginIds(new Set());
    expect(runtime.catalog[0]?.state).toBe('disabled');
    expect(runtime.registry.list('control')).toEqual([]);

    await runtime.setEnabledPluginIds(new Set([pluginId]));
    expect(runtime.catalog[0]?.state).toBe('active');
    expect(runtime.registry.list('control')[0]?.plugin.generation).toBe(2);
    await runtime.revoke();
  });

  it('动态重新启用失败时发布失败 generation 与诊断，且不复活旧贡献', async () => {
    const fixture = await bundledFixture({ failSecondActivation: true });
    const runtime = await startPluginRuntimeHost({ bundled: fixture });
    const pluginId = '@fixture/runtime-host';
    const identity = (generation: number) => ({ id: pluginId, version: '1.0.0', generation });

    await runtime.setEnabledPluginIds(new Set());
    await expect(runtime.setEnabledPluginIds(new Set([pluginId]))).rejects.toThrow(
      'SECOND_ACTIVATION_FAILED',
    );

    expect(runtime.catalog[0]).toMatchObject({
      state: 'failed',
      code: 'PLUGIN_LOAD_FAILED',
      reason: 'SECOND_ACTIVATION_FAILED',
    });
    expect(runtime.registry.generationState(identity(2))).toBe('failed');
    expect(runtime.registry.list()).toEqual([
      expect.objectContaining({ kind: 'expert-package-migration', id: 'legacy-expert' }),
    ]);

    await runtime.setEnabledPluginIds(new Set([pluginId]));
    expect(runtime.catalog[0]?.state).toBe('active');
    expect(runtime.registry.list('control')[0]?.plugin.generation).toBe(3);
    await runtime.revoke();
  });

  it('bundled activation failure 只发布新 immutable snapshot，不改写旧引用', async () => {
    const fixture = await bundledFixture({ failSecondActivation: true });
    const runtime = await startPluginRuntimeHost({ bundled: fixture });
    const pluginId = '@fixture/runtime-host';
    const active = runtime.snapshot();
    const activeEntry = active.catalog[0];

    await runtime.setEnabledPluginIds(new Set());
    const disabled = runtime.snapshot();
    await expect(runtime.setEnabledPluginIds(new Set([pluginId]))).rejects.toThrow(
      'SECOND_ACTIVATION_FAILED',
    );
    const failed = runtime.snapshot();

    expect(activeEntry).toMatchObject({ state: 'active' });
    expect(disabled.catalog[0]).toMatchObject({ state: 'disabled' });
    expect(failed.catalog[0]).toMatchObject({
      state: 'failed',
      code: 'PLUGIN_LOAD_FAILED',
      reason: 'SECOND_ACTIVATION_FAILED',
    });
    expect(active.revision).toBeLessThan(disabled.revision);
    expect(disabled.revision).toBeLessThan(failed.revision);
    expect(runtime.snapshot()).toBe(failed);
    await runtime.revoke();
  });

  it('动态重新启用加载失败时发布失败 generation 与诊断，且不复活旧贡献', async () => {
    const fixture = await bundledFixture({ failSecondLoad: true });
    const runtime = await startPluginRuntimeHost({ bundled: fixture });
    const pluginId = '@fixture/runtime-host';

    await runtime.setEnabledPluginIds(new Set());
    await expect(runtime.setEnabledPluginIds(new Set([pluginId]))).rejects.toThrow(
      'SECOND_LOAD_FAILED',
    );

    expect(runtime.catalog[0]).toMatchObject({
      state: 'failed',
      code: 'PLUGIN_LOAD_FAILED',
      reason: 'SECOND_LOAD_FAILED',
    });
    expect(
      runtime.registry.generationState({ id: pluginId, version: '1.0.0', generation: 2 }),
    ).toBe('failed');
    expect(runtime.registry.list()).toEqual([
      expect.objectContaining({ kind: 'expert-package-migration', id: 'legacy-expert' }),
    ]);
    await runtime.revoke();
  });

  it('运行期按当前激活集合重算 optional 缺席说明，并按 required 闭包停用消费方', async () => {
    const fixture = await dependencyFixture();
    const runtime = await startPluginRuntimeHost({ bundled: fixture });
    const stateOf = (pluginId: string) =>
      runtime.catalog.find((entry) => entry.manifest.id === pluginId)?.state;

    expect(stateOf(fixture.ids.optional)).toBe('active');
    expect(stateOf(fixture.ids.required)).toBe('active');

    await runtime.setEnabledPluginIds(new Set([fixture.ids.optional, fixture.ids.required]));

    expect(stateOf(fixture.ids.provider)).toBe('disabled');
    expect(stateOf(fixture.ids.optional)).toBe('active');
    expect(stateOf(fixture.ids.required)).toBe('disabled');

    await runtime.setEnabledPluginIds(new Set(Object.values(fixture.ids)));

    expect(stateOf(fixture.ids.provider)).toBe('active');
    expect(stateOf(fixture.ids.optional)).toBe('active');
    expect(stateOf(fixture.ids.required)).toBe('active');
    await runtime.revoke();
  });

  it('初始激活先对策略集合应用 required 闭包', async () => {
    const fixture = await dependencyFixture();
    const runtime = await startPluginRuntimeHost({
      bundled: fixture,
      enabled: (manifest) => manifest.id !== fixture.ids.provider,
    });
    const entryOf = (pluginId: string) =>
      runtime.catalog.find((entry) => entry.manifest.id === pluginId);

    expect(entryOf(fixture.ids.provider)?.state).toBe('disabled');
    expect(entryOf(fixture.ids.required)).toMatchObject({ state: 'disabled' });
    expect(entryOf(fixture.ids.required)?.code).toBeUndefined();
    expect(entryOf(fixture.ids.optional)).toMatchObject({
      state: 'active',
      code: 'PLUGIN_OPTIONAL_DEPENDENCY_MISSING',
    });
    await runtime.revoke();
  });

  it('catalog snapshot 固定可选依赖诊断，下一 revision 才反映变化', async () => {
    const fixture = await dependencyFixture();
    const runtime = await startPluginRuntimeHost({ bundled: fixture });
    const optional = runtime.catalog.find((entry) => entry.manifest.id === fixture.ids.optional);

    expect(optional).toMatchObject({ state: 'active' });
    expect(optional?.code).toBeUndefined();
    expect(optional?.reason).toBeUndefined();

    await runtime.setEnabledPluginIds(new Set([fixture.ids.optional]));
    const degraded = runtime.catalog.find((entry) => entry.manifest.id === fixture.ids.optional);
    expect(optional).toMatchObject({ state: 'active' });
    expect(degraded).toMatchObject({
      state: 'active',
      code: 'PLUGIN_OPTIONAL_DEPENDENCY_MISSING',
    });
    expect(degraded?.reason).toContain(fixture.ids.provider);

    await runtime.setEnabledPluginIds(new Set([fixture.ids.provider, fixture.ids.optional]));
    expect(degraded).toMatchObject({ code: 'PLUGIN_OPTIONAL_DEPENDENCY_MISSING' });
    const restored = runtime.catalog.find((entry) => entry.manifest.id === fixture.ids.optional);
    expect(restored).toMatchObject({ state: 'active' });
    expect(restored?.code).toBeUndefined();
    expect(restored?.reason).toBeUndefined();
    await runtime.revoke();
  });

  it('pre-activation barrier 报告迁移未完成时不执行行为入口', async () => {
    const fixture = await bundledFixture();

    const runtime = await startPluginRuntimeHost({
      bundled: fixture,
      beforeActivation: async (catalog) => {
        expect(catalog[0]?.state).toBe('discovered');
        return [
          {
            pluginId: '@fixture/runtime-host',
            state: 'migration-pending',
            code: 'MIGRATION_SOURCE_MISSING',
            reason: '必需旧来源尚未提供。',
          },
        ];
      },
    });

    expect(runtime.registry.list()).toEqual([
      expect.objectContaining({ kind: 'expert-package-migration', id: 'legacy-expert' }),
    ]);
    expect(runtime.catalog[0]).toMatchObject({
      state: 'migration-pending',
      code: 'MIGRATION_SOURCE_MISSING',
    });
    await runtime.setEnabledPluginIds(new Set());
    expect(runtime.catalog[0]).toMatchObject({
      state: 'migration-pending',
      code: 'MIGRATION_SOURCE_MISSING',
    });
    await runtime.revoke();
  });
});
