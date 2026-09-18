import type { WikiSnapshot } from '@topos/plugin-wiki/browser';
import type { HostBridge } from '@topos/ui/rpc.js';
import type { WikiService } from '../model/ports.js';

export function createWikiService(bridge: HostBridge | undefined): WikiService | undefined {
  return bridge === undefined
    ? undefined
    : {
        image: async (workspaceId, path) =>
          (await bridge.call('wiki.image', { workspaceId, path })) as string,
        remove: async (workspaceId, path) => {
          await bridge.call('wiki.delete', { workspaceId, path, confirmed: true });
        },
        rename: async (workspaceId, path, name) =>
          ((await bridge.call('wiki.rename', { workspaceId, path, name })) as { path: string })
            .path,
        snapshot: async (workspaceId) =>
          (await bridge.call('wiki.snapshot', { workspaceId })) as WikiSnapshot,
      };
}
