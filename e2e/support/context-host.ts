import { readFile } from 'node:fs/promises';
import { ToposHost } from '@topos/host';
import type { ModelTransport } from '@topos/core';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import type { ToposPluginModule } from '@topos/plugin-node-api';
import { activatePlugin, createPluginContributionRegistry } from '@topos/plugin-runtime';

import { installPluginCatalog } from '../../packages/topos-host/src/plugin-catalog-rpc.ts';

/** 通过真实清单和运行贡献装配上下文 owner，避免裸 Host 被误当作已加载发行能力。 */
export async function openContextHost(home: string, transport: ModelTransport) {
  const registry = createPluginContributionRegistry();
  const catalog: import('@topos/plugin-runtime').PluginRuntimeCatalogEntry[] = [];
  for (const name of ['work', 'context']) {
    const root = new URL(`../../packages/topos-plugin-${name}/`, import.meta.url);
    const manifest = parseToposPluginManifest(
      await readFile(new URL('package.json', root), 'utf8'),
    );
    const entry = manifest.runtime.entry.replace(/^dist\//u, 'src/').replace(/\.js$/u, '.ts');
    const { default: plugin } = (await import(new URL(entry, root).href)) as {
      default: ToposPluginModule;
    };
    await activatePlugin({ ...plugin, manifest, generation: 1, contributionSink: registry });
    catalog.push({
      manifest,
      source: 'bundled',
      state: 'active',
      nativeCapabilities: [],
      packageRoot: root.pathname,
      digest: `sha256:${'1'.repeat(64)}`,
    });
  }
  const host = new ToposHost({
    home,
    homedir: home,
    env: {},
    transport,
    pluginContributions: registry,
  });
  installPluginCatalog(host, catalog);
  return host;
}
