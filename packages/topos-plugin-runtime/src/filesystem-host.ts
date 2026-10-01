import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { parseBundledPluginCatalog } from './bundled-catalog.js';
import {
  startPluginRuntimeHost,
  type PluginRuntimeHost,
  type PluginRuntimeHostOptions,
} from './host-runtime.js';

export interface FilesystemPluginRuntimeHostOptions extends Omit<
  PluginRuntimeHostOptions,
  'bundled' | 'installedRoot'
> {
  readonly bundledRoot?: string;
  readonly installedRoot?: string;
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
  return startPluginRuntimeHost({
    ...(bundled === undefined ? {} : { bundled }),
    ...(options.installedRoot === undefined ? {} : { installedRoot: options.installedRoot }),
    ...(options.allowInstalledOverride === undefined
      ? {}
      : { allowInstalledOverride: options.allowInstalledOverride }),
    ...(options.enabled === undefined ? {} : { enabled: options.enabled }),
    ...(options.beforeActivation === undefined
      ? {}
      : { beforeActivation: options.beforeActivation }),
  });
}
