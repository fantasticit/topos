import type { PluginRuntimeHostOptions } from './host-runtime-contract.js';
import {
  discoverStagedInstalledPlugins,
  type ExecutableInstalledPluginDiscovery,
} from './installed-discovery.js';
import { stageInstalledPackages } from './installed-staging.js';

export type InstalledDiscoveryProvider = () => Promise<ExecutableInstalledPluginDiscovery>;

export function installedDiscoveryOf(
  options: PluginRuntimeHostOptions,
  compatAuthorityEstablished: boolean,
  provider: InstalledDiscoveryProvider | undefined,
): Promise<ExecutableInstalledPluginDiscovery> {
  if (provider !== undefined) {
    return provider();
  }
  if (options.installedRoot === undefined) {
    return Promise.resolve({ candidates: [], rejected: [] });
  }
  return stageAndDiscover(options, options.installedRoot, compatAuthorityEstablished);
}

async function stageAndDiscover(
  options: PluginRuntimeHostOptions,
  installedRoot: string,
  compatAuthorityEstablished: boolean,
): Promise<ExecutableInstalledPluginDiscovery> {
  const staged = await stageInstalledPackages(installedRoot, `${installedRoot}.objects`);
  const discovered = await discoverStagedInstalledPlugins(
    staged.staged,
    compatAuthorityEstablished,
    { importModule: options.installedImportModule },
  );
  return Object.freeze({
    candidates: discovered.candidates,
    rejected: Object.freeze([...staged.rejected, ...discovered.rejected]),
  });
}
