import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';

/** 管理详情投影；声明、来源、运行状态各保留原义，不把声明当授权。 */
export function pluginDetailsOf(host: ToposHost, pluginId: string) {
  const catalog = pluginCatalogOf(host);
  const entry = catalog.find((row) => row.manifest.id === pluginId);
  if (entry === undefined) {
    throw new HostError('PLUGIN_NOT_FOUND', '插件当前不可用，请重新读取插件列表后重试。');
  }
  const { manifest } = entry;
  return {
    connection: manifest.connection ?? { kind: 'none' as const },
    id: manifest.id,
    title: manifest.capability.title,
    description: manifest.capability.description,
    version: manifest.version,
    digest: entry.digest,
    source: entry.source,
    state: entry.state,
    dependencies: manifest.capability.dependencies.map((dependency) => ({
      ...dependency,
      title:
        catalog.find((row) => row.manifest.id === dependency.id)?.manifest.capability.title ?? null,
    })),
    contributions: {
      tools: manifest.declares.tools.length,
      controls: manifest.declares.controls.length,
      surfaces: manifest.declares.surfaces.map(({ title, slot, lifecycle }) => ({
        title,
        slot,
        lifecycle,
      })),
    },
    authorization: { state: 'unavailable' as const },
    updates: { state: 'not-connected' as const },
  };
}
