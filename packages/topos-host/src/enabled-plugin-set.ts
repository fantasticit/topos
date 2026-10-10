import { requiredPluginDependencyClosure } from '@topos/plugin-runtime';

import { capabilityEnabledSet, capabilityBlocksOf } from './host-capabilities.js';
import { readDisabledCapabilities } from './capability-state.js';
import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';

export interface EnabledPluginResolution {
  /** 用户/部署策略请求启用；用于 activation controller，包含当前 disabled 的待重启 generation。 */
  readonly requested: ReadonlySet<string>;
  /** 已处于 active/degraded 且可进入 background/run 的集合。 */
  readonly runnable: ReadonlySet<string>;
}

/** capability key → plugin id 的唯一领域无关投影。 */
export function resolveEnabledPlugins(
  host: ToposHost,
  enabledCapabilities: ReadonlySet<string>,
): EnabledPluginResolution {
  const catalog = pluginCatalogOf(host);
  const manifests = catalog.map((entry) => entry.manifest);
  const requested = requiredPluginDependencyClosure(
    manifests,
    new Set(
      catalog
        .filter((entry) => enabledCapabilities.has(entry.manifest.capability.key))
        .map((entry) => entry.manifest.id),
    ),
  );
  const runnable = requiredPluginDependencyClosure(
    manifests,
    new Set(
      catalog
        .filter(
          (entry) =>
            requested.has(entry.manifest.id) &&
            (entry.state === 'active' || entry.state === 'degraded'),
        )
        .map((entry) => entry.manifest.id),
    ),
  );
  return Object.freeze({ requested, runnable });
}

/** 同一份能力裁决投影成可进入本轮生命周期的插件所有者集合。 */
export async function enabledPluginIdsOf(host: ToposHost): Promise<ReadonlySet<string>> {
  const enabled = capabilityEnabledSet({
    blocks: capabilityBlocksOf(host),
    env: host.env,
    disabled: await readDisabledCapabilities(host.process.docs),
  });
  return resolveEnabledPlugins(host, enabled).runnable;
}

export function pluginIdsForEnabledCapabilities(
  host: ToposHost,
  enabled: ReadonlySet<string>,
): ReadonlySet<string> {
  return resolveEnabledPlugins(host, enabled).runnable;
}

/**
 * 用户（与部署策略）**要求**启用的插件，不看它此刻是否在运行。「停用」只按这一份判：排空中的
 * 那一代不在 `runnable` 里，而宿主收场时每一代都在排空——按运行态判会把收场当成停用。
 */
export async function requestedPluginIdsOf(host: ToposHost): Promise<ReadonlySet<string>> {
  const enabled = capabilityEnabledSet({
    blocks: capabilityBlocksOf(host),
    env: host.env,
    disabled: await readDisabledCapabilities(host.process.docs),
  });
  return resolveEnabledPlugins(host, enabled).requested;
}
