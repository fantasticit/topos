import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { parseBundledPluginCatalog } from './bundled-catalog.js';
import type { BundledContentVerification } from './bundled-structure.js';
import {
  startPluginRuntimeHost,
  type PluginRuntimeHost,
  type PluginRuntimeHostOptions,
} from './host-runtime.js';

export interface FilesystemPluginRuntimeHostOptions extends Omit<
  PluginRuntimeHostOptions,
  'bundled'
> {
  readonly bundledRoot?: string;
  /** 随发行物目录的内容核对方式；缺省全量（`topos-bundled-catalog-trust`）。 */
  readonly bundledContentVerification?: BundledContentVerification;
}

export async function startFilesystemPluginRuntimeHost(
  options: FilesystemPluginRuntimeHostOptions,
): Promise<PluginRuntimeHost> {
  const bundled =
    options.bundledRoot === undefined
      ? undefined
      : {
          root: options.bundledRoot,
          ...(options.bundledContentVerification === undefined
            ? {}
            : { contentVerification: options.bundledContentVerification }),
          catalog: parseBundledPluginCatalog(
            await readFile(path.join(options.bundledRoot, 'plugin-catalog.json'), 'utf8'),
          ),
        };
  return startPluginRuntimeHost({
    ...(options.localRoot === undefined ? {} : { localRoot: options.localRoot }),
    ...(bundled === undefined ? {} : { bundled }),
    ...(options.enabled === undefined ? {} : { enabled: options.enabled }),
    ...(options.beforeDiscovery === undefined ? {} : { beforeDiscovery: options.beforeDiscovery }),
    ...(options.beforeActivation === undefined
      ? {}
      : { beforeActivation: options.beforeActivation }),
    ...(options.onProjectionDropped === undefined
      ? {}
      : { onProjectionDropped: options.onProjectionDropped }),
    ...(options.onStartupTrace === undefined ? {} : { onStartupTrace: options.onStartupTrace }),
    ...(options.deferActivation === undefined ? {} : { deferActivation: options.deferActivation }),
  });
}
