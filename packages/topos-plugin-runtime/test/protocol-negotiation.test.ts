import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  materializeExpertPackageManifest,
  pluginPackageDigest,
  startPluginRuntimeHost,
  type BundledPluginCatalog,
} from '@/index.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map(async (root) => rm(root, { recursive: true, force: true })),
  );
});

async function incompatibleFixture(): Promise<{
  readonly root: string;
  readonly catalog: BundledPluginCatalog;
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-runtime-protocol-'));
  roots.push(root);
  const packageRoot = path.join(root, 'packages', 'incompatible');
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await Promise.all(
    ['plugin.js', 'migrate.js', 'expert-compat.js'].map(async (file) =>
      writeFile(path.join(packageRoot, 'dist', file), 'export const fixture = true;\n'),
    ),
  );
  return {
    root,
    catalog: {
      version: 1,
      profile: 'fixture',
      entries: [
        {
          manifest: {
            id: '@fixture/incompatible',
            version: '1.0.0',
            protocol: { major: 2, minor: 0 },
            runtime: { entry: 'dist/plugin.js' },
            migration: {
              entry: 'dist/migrate.js',
              legacySources: [],
              targets: [],
            },
            capability: {
              key: 'incompatible',
              title: 'incompatible',
              description: 'incompatible',
              defaultEnabled: true,
              dependencies: [],
              requires: [],
              modelSlots: [],
            },
            declares: {
              tools: [],
              prompts: [],
              controls: ['status'],
              surfaces: [],
              appActions: [],
              events: [],
              interceptors: [],
              expertPackageMigrations: [{ id: 'legacy-expert', entry: 'dist/expert-compat.js' }],
              backgroundServices: [],
              providedSlots: [],
              consumedSlots: [],
            },
          },
          packageRoot: 'packages/incompatible',
          digest: await pluginPackageDigest(packageRoot),
          pluginKey: 'incompatible',
          policy: { trusted: true, removable: false, nativeCapabilities: [] },
          dependencyClosure: [],
        },
      ],
    },
  };
}

describe('插件协议门闩', () => {
  it('不兼容的 bundled 候选不暴露迁移或兼容入口，也不加载行为入口', async () => {
    const fixture = await incompatibleFixture();
    const importModule = vi.fn(async (entryPath: string) => {
      if (entryPath.endsWith('/plugin.js')) {
        return { activate: vi.fn() };
      }
      return { migrate: vi.fn(async () => ({ writes: [], secretWrites: [], cleanup: [] })) };
    });

    const runtime = await startPluginRuntimeHost({
      bundled: { ...fixture, importModule },
      beforeActivation: async (catalog) => {
        expect(catalog).toEqual([
          expect.objectContaining({
            state: 'incompatible',
            code: 'PLUGIN_PROTOCOL_MAJOR_UNSUPPORTED',
          }),
        ]);
        expect(catalog[0]?.loadMigration).toBeUndefined();
        return [];
      },
    });

    expect(runtime.catalog).toEqual([
      expect.objectContaining({
        state: 'incompatible',
        code: 'PLUGIN_PROTOCOL_MAJOR_UNSUPPORTED',
      }),
    ]);
    expect(runtime.registry.list()).toEqual([]);
    await expect(
      materializeExpertPackageManifest(runtime.registry, {
        source: '/tmp/expert.json',
        text: '{"legacy-field":true}',
      }),
    ).resolves.toBe('{"legacy-field":true}');
    expect(importModule).not.toHaveBeenCalled();
    await runtime.revoke();
  });
});
