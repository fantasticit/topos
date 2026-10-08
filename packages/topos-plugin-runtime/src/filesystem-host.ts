import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { parseBundledPluginCatalog } from './bundled-catalog.js';
import {
  startPluginRuntimeHostWithInstalledDiscovery,
  type PluginRuntimeHost,
  type PluginRuntimeHostOptions,
} from './host-runtime.js';
import { discoverStagedInstalledPlugins } from './installed-discovery.js';
import { stageInstalledPackages } from './installed-staging.js';

export interface FilesystemPluginRuntimeHostOptions extends Omit<
  PluginRuntimeHostOptions,
  'bundled' | 'installedRoot'
> {
  readonly bundledRoot?: string;
  readonly installedRoot?: string;
  readonly installedObjectRoot?: string;
}

export async function startFilesystemPluginRuntimeHost(
  options: FilesystemPluginRuntimeHostOptions,
): Promise<PluginRuntimeHost> {
  const bundled =
    options.bundledRoot === undefined
      ? undefined
      : {
          root: options.bundledRoot,
          catalog: parseBundledPluginCatalog(
            await readFile(path.join(options.bundledRoot, 'plugin-catalog.json'), 'utf8'),
          ),
        };
  const discoverInstalled = async () => {
    if (options.installedRoot === undefined) {
      return Object.freeze({ candidates: Object.freeze([]), rejected: Object.freeze([]) });
    }
    const staged = await stageInstalledPackages(
      options.installedRoot,
      options.installedObjectRoot ?? `${options.installedRoot}.objects`,
    );
    const discovered = await discoverStagedInstalledPlugins(staged.staged);
    return Object.freeze({
      candidates: discovered.candidates,
      rejected: Object.freeze([...staged.rejected, ...discovered.rejected]),
    });
  };
  return startPluginRuntimeHostWithInstalledDiscovery(
    {
      ...(bundled === undefined ? {} : { bundled }),
      ...(options.allowInstalledOverride === undefined
        ? {}
        : { allowInstalledOverride: options.allowInstalledOverride }),
      ...(options.enabled === undefined ? {} : { enabled: options.enabled }),
      ...(options.beforeInstalledDiscovery === undefined
        ? {}
        : { beforeInstalledDiscovery: options.beforeInstalledDiscovery }),
      ...(options.beforeActivation === undefined
        ? {}
        : { beforeActivation: options.beforeActivation }),
    },
    discoverInstalled,
  );
}
