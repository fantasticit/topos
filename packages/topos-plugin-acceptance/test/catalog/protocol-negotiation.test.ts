import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { ToposPluginManifest } from '@topos/plugin-contract';
import {
  materializeExpertPackageManifest,
  pluginPackageDigest,
  startPluginRuntimeHost,
  type BundledPluginCatalog,
  type PluginRuntimeHostOptions,
} from '@topos/plugin-runtime';
import { afterEach, describe, expect, it } from 'vitest';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map(async (root) => rm(root, { recursive: true, force: true })),
  );
});

function manifest(): ToposPluginManifest {
  return {
    id: '@fixture/protocol-v2',
    version: '1.0.0',
    protocol: { major: 2, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    migration: { entry: 'dist/migrate.js', legacySources: [], targets: [] },
    capability: {
      key: 'protocol-v2',
      title: 'protocol-v2',
      description: 'protocol-v2',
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
  };
}

async function writeEntry(packageRoot: string, file: string, marker: string): Promise<void> {
  await writeFile(
    path.join(packageRoot, 'dist', file),
    `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'loaded'); export function activate() {} export function migrate() { return { writes: [], secretWrites: [], cleanup: [] }; }\n`,
  );
}

async function fixture(source: 'bundled' | 'installed'): Promise<{
  readonly options: PluginRuntimeHostOptions;
  readonly markers: readonly string[];
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), `topos-acceptance-protocol-${source}-`));
  roots.push(root);
  const packageRoot = path.join(
    root,
    source === 'bundled' ? 'packages/protocol-v2' : 'protocol-v2',
  );
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  const markers = ['plugin', 'migration', 'expert'].map((name) =>
    path.join(root, `${name}.loaded`),
  );
  await Promise.all([
    writeEntry(packageRoot, 'plugin.js', markers[0]!),
    writeEntry(packageRoot, 'migrate.js', markers[1]!),
    writeEntry(packageRoot, 'expert-compat.js', markers[2]!),
  ]);
  if (source === 'installed') {
    const declaration = manifest();
    await writeFile(
      path.join(packageRoot, 'package.json'),
      JSON.stringify({
        name: declaration.id,
        version: declaration.version,
        toposPlugin: {
          protocol: '2.0',
          runtime: declaration.runtime,
          migration: declaration.migration,
          capability: declaration.capability,
          declares: declaration.declares,
        },
      }),
    );
    return { options: { installedRoot: root, enabled: () => true }, markers };
  }
  const catalog: BundledPluginCatalog = {
    version: 1,
    profile: 'fixture',
    entries: [
      {
        manifest: manifest(),
        packageRoot: 'packages/protocol-v2',
        digest: await pluginPackageDigest(packageRoot),
        pluginKey: 'protocol-v2',
        policy: { trusted: true, removable: false, nativeCapabilities: [] },
        dependencyClosure: [],
      },
    ],
  };
  return { options: { bundled: { catalog, root } }, markers };
}

async function missing(pathname: string): Promise<boolean> {
  return access(pathname).then(
    () => false,
    () => true,
  );
}

describe('候选来源的协议门闩', () => {
  it.each(['bundled', 'installed'] as const)(
    '%s 不兼容候选在行为、迁移与兼容入口前停止',
    async (source) => {
      const setup = await fixture(source);
      const runtime = await startPluginRuntimeHost({
        ...setup.options,
        beforeActivation: async (catalog) => {
          expect(catalog[0]).toMatchObject({
            state: 'incompatible',
            code: 'PLUGIN_PROTOCOL_MAJOR_UNSUPPORTED',
          });
          expect(catalog[0]?.loadMigration).toBeUndefined();
          return [];
        },
      });
      try {
        expect(runtime.catalog[0]).toMatchObject({
          state: 'incompatible',
          code: 'PLUGIN_PROTOCOL_MAJOR_UNSUPPORTED',
        });
        await materializeExpertPackageManifest(runtime.registry, {
          source: '/tmp/expert.json',
          text: '{}',
        });
        await expect(Promise.all(setup.markers.map(missing))).resolves.toEqual([true, true, true]);
      } finally {
        await runtime.revoke();
      }
    },
  );
});
