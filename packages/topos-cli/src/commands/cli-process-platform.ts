import type { ProcessContext } from '@topos/core';
import {
  createNodeProcessPlatform,
  type NodeProcessBackendPort,
  type ProcessDeploymentCeilingV1,
  type ProcessExecutableResolver,
} from '@topos/plugin-node-api/node';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

export interface CliProcessPlatformOptions {
  readonly runtime: ProcessContext;
  readonly catalog: readonly PluginRuntimeCatalogEntry[];
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly deployment?: ProcessDeploymentCeilingV1 | undefined;
  readonly resolver?: ProcessExecutableResolver | undefined;
  readonly backend?: NodeProcessBackendPort | undefined;
}

/** CLI 组合根只注入 catalog、存储与环境；缺省不签发任何 executable grant。 */
export function createCliProcessPlatform(options: CliProcessPlatformOptions) {
  return createNodeProcessPlatform({
    docs: options.runtime.docs,
    home: options.runtime.home,
    environment: options.environment,
    catalogOf: (plugin) =>
      options.catalog.find(
        (entry) => entry.manifest.id === plugin.id && entry.manifest.version === plugin.version,
      ),
    ...(options.deployment === undefined ? {} : { deployment: options.deployment }),
    ...(options.resolver === undefined ? {} : { resolver: options.resolver }),
    ...(options.backend === undefined ? {} : { backend: options.backend }),
  });
}
