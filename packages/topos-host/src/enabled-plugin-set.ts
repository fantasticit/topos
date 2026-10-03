import { capabilityEnabledSet, capabilityBlocksOf } from './host-capabilities.js';
import { readDisabledCapabilities } from './capability-state.js';
import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';

/** 同一份能力裁决投影成可进入本轮生命周期的插件所有者集合。 */
export async function enabledPluginIdsOf(host: ToposHost): Promise<ReadonlySet<string>> {
  const enabled = capabilityEnabledSet({
    blocks: capabilityBlocksOf(host),
    env: host.env,
    disabled: await readDisabledCapabilities(host.process.docs),
  });
  return pluginIdsForEnabledCapabilities(host, enabled);
}

export function pluginIdsForEnabledCapabilities(
  host: ToposHost,
  enabled: ReadonlySet<string>,
): ReadonlySet<string> {
  return new Set(
    pluginCatalogOf(host)
      .filter(
        (entry) =>
          (entry.state === 'active' || entry.state === 'degraded') &&
          enabled.has(entry.manifest.capability.key),
      )
      .map((entry) => entry.manifest.id),
  );
}
