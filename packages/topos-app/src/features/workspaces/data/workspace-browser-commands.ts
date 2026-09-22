import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { WorkspaceBrowserPort } from '@/features/workspaces/model/workspace-browser.js';

export function createWorkspaceBrowserPort(bridge: HostBridge): WorkspaceBrowserPort {
  return {
    async list(workspaceId, path, offset) {
      return (await bridge.call('workspace.browser.list', {
        workspaceId,
        path,
        offset,
      })) as Awaited<ReturnType<WorkspaceBrowserPort['list']>>;
    },
    async read(workspaceId, path) {
      return (await bridge.call('workspace.browser.read', {
        workspaceId,
        path,
      })) as Awaited<ReturnType<WorkspaceBrowserPort['read']>>;
    },
  };
}
