import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { ToposPluginManifest } from '@topos/plugin-contract';
import type { PluginRegistrar } from '@topos/plugin-node-api';
import {
  type BundledPluginCatalog,
  pluginPackageDigest,
  type PluginRuntimeHost,
  startPluginRuntimeHost,
} from '@topos/plugin-runtime';

export interface RuntimePluginFixture {
  readonly manifest: ToposPluginManifest;
  readonly policy?: BundledPluginCatalog['entries'][number]['policy'];
  /** 每次激活（每个 generation）都会重新调用；夹具借此观察换代。 */
  readonly activate: (registrar: PluginRegistrar) => void;
}

/**
 * 经真实 bundled 加载、摘要校验与激活控制器起一份插件运行时；模块本体由内存提供，
 * 不读取任何业务插件目录。
 */
export async function startRuntimePlugins(
  plugins: readonly RuntimePluginFixture[],
): Promise<{ readonly runtime: PluginRuntimeHost; dispose(): Promise<void> }> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-host-runtime-plugins-'));
  const entries: BundledPluginCatalog['entries'][number][] = [];
  const modules = new Map<string, RuntimePluginFixture>();
  for (const plugin of plugins) {
    const key = plugin.manifest.capability.key;
    const packageRoot = path.join(root, 'packages', key);
    await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
    await writeFile(path.join(packageRoot, 'dist', 'plugin.js'), 'export function activate() {}\n');
    modules.set(path.resolve(packageRoot, plugin.manifest.runtime.entry), plugin);
    entries.push({
      manifest: plugin.manifest,
      packageRoot: `packages/${key}`,
      digest: await pluginPackageDigest(packageRoot),
      pluginKey: key,
      policy: plugin.policy ?? { trusted: true, removable: false, nativeCapabilities: [] },
      dependencyClosure: plugin.manifest.capability.dependencies.map((dependency) => dependency.id),
    });
  }
  const runtime = await startPluginRuntimeHost({
    bundled: {
      root,
      catalog: { version: 1, profile: 'fixture', entries },
      importModule: async (entryPath) => {
        const plugin = modules.get(path.resolve(entryPath));
        if (plugin === undefined) {
          throw new Error(`夹具没有 ${entryPath}`);
        }
        return { activate: (registrar: PluginRegistrar) => plugin.activate(registrar) };
      },
    },
  });
  return {
    runtime,
    async dispose() {
      try {
        await runtime.revoke();
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  };
}
