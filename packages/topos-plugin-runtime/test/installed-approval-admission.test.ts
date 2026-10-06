import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  materializeExpertPackageManifest,
  pluginPackageDigest,
  startPluginRuntimeHost,
  type BundledPluginCatalog,
} from '@/index.js';
import { VERIFIED_LEGACY_COMPAT_AUTHORITY } from '@/compat-authority.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function installedFixture() {
  const installedRoot = await mkdtemp(path.join(os.tmpdir(), 'topos-installed-admission-'));
  roots.push(installedRoot);
  const packageRoot = path.join(installedRoot, 'fixture');
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await Promise.all([
    writeFile(path.join(packageRoot, 'dist/plugin.js'), 'export function activate() {}\n'),
    writeFile(path.join(packageRoot, 'dist/migrate.js'), 'export function migrate() {}\n'),
    writeFile(path.join(packageRoot, 'dist/expert.js'), 'export function migrate() {}\n'),
    writeFile(path.join(packageRoot, 'dist/compat.js'), 'export default { version: 1 };\n'),
  ]);
  const packageJson = JSON.stringify({
    name: '@fixture/installed-admission',
    version: '1.0.0',
    type: 'module',
    toposPlugin: {
      protocol: '1.0',
      runtime: { entry: 'dist/plugin.js' },
      compat: {
        entry: 'dist/compat.js',
        version: '1.0.0',
        legacyEventVersions: ['1.0'],
        ownedLegacyEventTypes: ['legacy.fixture.event'],
        ownedLegacyToolIds: [],
      },
      migration: {
        entry: 'dist/migrate.js',
        legacySources: [
          { id: 'legacy', locator: 'doc:config.json', selectors: ['/legacy'], required: true },
        ],
        targets: [{ locator: 'doc:config.json', selectors: ['/extensions/fixture'] }],
      },
      capability: {
        key: 'installed-admission',
        title: '安装插件准入夹具',
        description: '验证未批准安装插件的四个可执行入口全部关闭。',
        defaultEnabled: true,
        dependencies: [],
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
        expertPackageMigrations: [{ id: 'legacy-expert', entry: 'dist/expert.js' }],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
      },
    },
  });
  await writeFile(path.join(packageRoot, 'package.json'), packageJson);
  return {
    installedRoot,
    manifest: parseToposPluginManifest(packageJson),
    digest: await pluginPackageDigest(packageRoot),
  };
}

function countingImporter(executions: Record<keyof ExecutionCounts, number>) {
  return vi.fn(async (specifier: string) => {
    if (specifier.startsWith('data:text/javascript')) {
      executions.compat += 1;
      return { default: { version: 1 } };
    }
    if (specifier.endsWith('/dist/plugin.js')) {
      executions.behavior += 1;
      return { activate() {} };
    }
    if (specifier.endsWith('/dist/migrate.js')) {
      executions.migration += 1;
      return { migrate() {} };
    }
    executions.expertMigration += 1;
    return { migrate: (_source: string, text: string) => text };
  });
}

interface ExecutionCounts {
  behavior: number;
  migration: number;
  expertMigration: number;
  compat: number;
}

const noExecutions = (): ExecutionCounts => ({
  behavior: 0,
  migration: 0,
  expertMigration: 0,
  compat: 0,
});

describe('installed approval admission', () => {
  it('没有 approval port 时四类可执行入口全部保持关闭且外部策略不能覆盖', async () => {
    const fixture = await installedFixture();
    const executions = noExecutions();
    const importModule = countingImporter(executions);
    const observedCatalogKeys: PropertyKey[][] = [];

    const runtime = await startPluginRuntimeHost({
      installedRoot: fixture.installedRoot,
      installedImportModule: importModule,
      enabled: () => true,
      [VERIFIED_LEGACY_COMPAT_AUTHORITY]: true,
      beforeActivation: async (catalog) => {
        observedCatalogKeys.push(Reflect.ownKeys(catalog[0] ?? {}));
        await catalog[0]?.loadMigration?.();
        return [
          {
            pluginId: fixture.manifest.id,
            state: 'failed',
            code: 'EXTERNAL_OVERRIDE_ATTEMPT',
            reason: '外部策略不得覆盖内置准入结论。',
          },
        ];
      },
    });

    await materializeExpertPackageManifest(runtime.registry, {
      source: '/tmp/expert.json',
      text: '{}',
    });
    await runtime.catalog[0]?.loadCompat?.();
    await runtime.setEnabledPluginIds(new Set(['@fixture/installed-admission']));

    expect(executions).toEqual({ behavior: 0, migration: 0, expertMigration: 0, compat: 0 });
    expect(importModule).not.toHaveBeenCalled();
    expect({
      catalog: runtime.catalog[0],
      beforeActivationKeys: observedCatalogKeys[0],
      publicKeys: Reflect.ownKeys(runtime.catalog[0] ?? {}),
    }).toMatchObject({
      catalog: {
        source: 'installed',
        state: 'approval-required',
        code: 'PLUGIN_APPROVAL_REQUIRED',
      },
      beforeActivationKeys: expect.not.arrayContaining(['loadMigration']),
      publicKeys: expect.not.arrayContaining(['loadMigration', 'loadCompat']),
    });
    await runtime.revoke();
  });

  it('bundled 的四类受信入口继续可达', async () => {
    const fixture = await installedFixture();
    const executions = noExecutions();
    const importModule = countingImporter(executions);
    const catalog: BundledPluginCatalog = {
      version: 1,
      profile: 'fixture',
      entries: [
        {
          manifest: fixture.manifest,
          packageRoot: 'fixture',
          digest: fixture.digest,
          pluginKey: 'installed-admission',
          policy: { trusted: true, removable: false, nativeCapabilities: [] },
          dependencyClosure: [],
        },
      ],
    };

    const runtime = await startPluginRuntimeHost({
      bundled: { root: fixture.installedRoot, catalog, importModule },
      [VERIFIED_LEGACY_COMPAT_AUTHORITY]: true,
      beforeActivation: async (entries) => {
        await entries[0]?.loadMigration?.();
        return [];
      },
    });
    await materializeExpertPackageManifest(runtime.registry, {
      source: '/tmp/expert.json',
      text: '{}',
    });
    await runtime.catalog[0]?.loadCompat?.();

    expect(runtime.catalog[0]?.state).toBe('active');
    expect(executions).toEqual({ behavior: 1, migration: 1, expertMigration: 1, compat: 1 });
    await runtime.revoke();
  });
});
