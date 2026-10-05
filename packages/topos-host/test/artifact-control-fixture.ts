import artifactPlugin from '@test-plugin/artifact';

import type { ToposHost } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';

import { TEST_PLUGIN_CATALOG } from './capability-fixture.js';
import { contributionsOf } from './plugin-contribution-fixture.js';
import { withHost } from './support.js';

const ARTIFACT_PLUGIN_ID = '@topos/plugin-artifact';

export const ARTIFACT_PLUGIN_CATALOG = TEST_PLUGIN_CATALOG.filter(
  (entry) => entry.manifest.id === ARTIFACT_PLUGIN_ID,
);

export async function artifactPluginContributions() {
  return contributionsOf([{ id: ARTIFACT_PLUGIN_ID, module: artifactPlugin }]);
}

export function installArtifactPluginCatalog(host: ToposHost): void {
  installPluginCatalog(host, ARTIFACT_PLUGIN_CATALOG);
}

export function artifactControlRequest(
  id: string | number,
  method: string,
  params: Record<string, unknown> = {},
) {
  return {
    jsonrpc: '2.0' as const,
    id,
    method: 'plugin.call',
    params: { pluginId: ARTIFACT_PLUGIN_ID, method, params },
  };
}

export async function withArtifactHost<T>(
  run: (host: ToposHost, home: string) => Promise<T>,
  options: NonNullable<Parameters<typeof withHost>[1]> = {},
): Promise<T> {
  return withHost(run, {
    ...options,
    pluginCatalog: ARTIFACT_PLUGIN_CATALOG,
    pluginContributions: await artifactPluginContributions(),
  });
}
