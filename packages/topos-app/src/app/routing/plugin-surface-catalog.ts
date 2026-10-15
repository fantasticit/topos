/**
 * 插件界面的 `catalog.read`：插件目录项、召唤目录里一位的头像，以及平台已在手里的几张目录
 * （从 `PluginSurfaceHost.tsx` 分出来是行数逼的，规则一处说了算）。
 */
import { avatarWorkspaceOf } from '@topos/ui/features/launchpad/model/summon-catalog.js';

interface CatalogBridge {
  call(method: string, params?: unknown): Promise<unknown>;
}

export type CatalogReadInput =
  | { readonly kind: 'plugin'; readonly id: string }
  | { readonly kind: 'avatar'; readonly id: string; readonly path: string }
  | { readonly kind: string; readonly id?: string; readonly path?: string };

export function performCatalogRead(
  bridge: CatalogBridge,
  input: CatalogReadInput,
  itemsOf: (kind: string) => readonly unknown[] | undefined,
): Promise<unknown> {
  if (input.kind === 'plugin') {
    return bridge.call('plugin.catalog.read', { id: input.id });
  }
  if (input.kind === 'avatar' && input.id !== undefined && input.path !== undefined) {
    // 召唤目录里一位的头像：与 App 自己取头像同一条宿主方法，宿主按已装的包与工作区核对。
    const ref = { id: input.id, path: input.path };
    const workspaceId = avatarWorkspaceOf(ref);
    return workspaceId === undefined
      ? bridge.call('summon.avatar', ref)
      : bridge.call('summon.avatar', { workspaceId, path: ref.path });
  }
  return Promise.resolve({ items: itemsOf(input.kind) ?? [] });
}
