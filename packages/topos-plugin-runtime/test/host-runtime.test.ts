import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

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

async function bundledFixture(): Promise<{
  readonly root: string;
  readonly catalog: BundledPluginCatalog;
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-runtime-host-'));
  roots.push(root);
  const packageRoot = path.join(root, 'packages', 'fixture');
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await writeFile(
    path.join(packageRoot, 'dist', 'plugin.js'),
    "export function activate(registrar) { registrar.register('control', 'ping', { ok: true }); registrar.register('surface', 'fixture-route', {}); }\n",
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
  };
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
      expect.objectContaining({ id: 'ping', value: { ok: true } }),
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
    await runtime.revoke();
  });
});
