import type { AssetListing } from '@topos/plugin-subagent/node';
import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

export interface AssetCatalog {
  readonly experts: readonly AssetListing[];
  readonly teams: readonly AssetListing[];
}

/** 真正走所有者绑定的通用目录，不复活已退役的宿主领域路由。 */
export async function readAssetCatalog(host: ToposHost): Promise<AssetCatalog> {
  const reply = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 'catalog',
    method: 'plugin.catalog',
    params: { group: 'summons', params: { workspaceId: 'w1' } },
  });
  if (!('result' in reply)) {
    throw new Error(JSON.stringify(reply));
  }
  const rows = reply.result as readonly { readonly items: AssetCatalog }[];
  return {
    experts: rows.flatMap((one) => one.items.experts),
    teams: rows.flatMap((one) => one.items.teams),
  };
}
