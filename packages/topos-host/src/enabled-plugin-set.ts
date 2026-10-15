/**
 * 宿主这一侧只做一件事：把目录与落盘偏好交给判据。**开不开的判定一个字都不在这里**——唯一判据是
 * `@topos/plugin-runtime` 的 `resolvePluginEnablement`，命令行用的是同一个函数。
 *
 * 桌面端「缺省全开、用户拨掉才关」：偏好表只记关掉的那些（`capability-state.ts`），因此每个
 * 受管插件都给出一条显式偏好，清单的 `defaultEnabled` 在桌面端不起作用（与迁移前一致）。
 */
import { resolvePluginEnablement, type PluginEnablement } from '@topos/plugin-runtime';
import type { ToposPluginManifest } from '@topos/plugin-contract';

import { readDisabledCapabilities } from './capability-state.js';
import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';

/** 由已读出的关闭集合求解；同一次请求里需要复用偏好时直接调这个。 */
export function pluginEnablementFrom(
  host: ToposHost,
  disabled: ReadonlySet<string>,
): PluginEnablement {
  const catalog = pluginCatalogOf(host);
  const manifests: readonly ToposPluginManifest[] = catalog.map((entry) => entry.manifest);
  return resolvePluginEnablement({
    manifests,
    environment: host.env,
    preferences: new Map(
      manifests.map((manifest) => [
        manifest.capability.key,
        !disabled.has(manifest.capability.key),
      ]),
    ),
    loaded: new Set(
      catalog
        .filter((entry) => entry.state === 'active' || entry.state === 'degraded')
        .map((entry) => entry.manifest.id),
    ),
  });
}

export async function pluginEnablementOf(host: ToposHost): Promise<PluginEnablement> {
  return pluginEnablementFrom(host, await readDisabledCapabilities(host.process.docs));
}

/** 可进入本轮生命周期（后台服务、运行装配、召唤、命令表）的插件所有者集合。 */
export async function enabledPluginIdsOf(host: ToposHost): Promise<ReadonlySet<string>> {
  return (await pluginEnablementOf(host)).runnable;
}
