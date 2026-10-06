import type { PluginRuntimeHostOptions } from './host-runtime-contract.js';
import {
  discoverStagedInstalledPlugins,
  type InstalledPluginRuntimeDiscovery,
} from './installed-discovery.js';
import { stageInstalledPackages } from './installed-staging.js';

export type InstalledDiscoveryProvider = () => Promise<InstalledPluginRuntimeDiscovery>;

export function installedDiscoveryOf(
  options: PluginRuntimeHostOptions,
  provider: InstalledDiscoveryProvider | undefined,
): Promise<InstalledPluginRuntimeDiscovery> {
  if (provider !== undefined) {
    return provider();
  }
  if (options.installedRoot === undefined) {
    return Promise.resolve({ candidates: [], rejected: [] });
  }
  return stageAndDiscover(options, options.installedRoot);
}

async function stageAndDiscover(
  options: PluginRuntimeHostOptions,
  installedRoot: string,
): Promise<InstalledPluginRuntimeDiscovery> {
  const staged = await stageInstalledPackages(installedRoot, `${installedRoot}.objects`);
  const discovered = await discoverStagedInstalledPlugins(staged.staged, {
    importModule: options.installedImportModule,
  });
  return Object.freeze({
    candidates: discovered.candidates,
    rejected: Object.freeze([...staged.rejected, ...discovered.rejected]),
  });
}
