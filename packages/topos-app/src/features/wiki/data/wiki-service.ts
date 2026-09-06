import type { WikiSnapshot } from '@topos/plugin-wiki/browser';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { WikiService } from '../model/ports.js';

export function createWikiService(bridge: HostBridge | undefined): WikiService | undefined {
  return bridge === undefined
    ? undefined
    : {
        snapshot: async (workspaceId) =>
          (await bridge.call('wiki.snapshot', { workspaceId })) as WikiSnapshot,
      };
}
