import type { HostBridge } from '@/platform/host/host-bridge.js';
import { RpcError } from '@/platform/host/rpc-client.js';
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
    async revision(workspaceId, path) {
      try {
        return (await bridge.call('workspace.browser.revision', {
          workspaceId,
          path,
        })) as string;
      } catch (cause) {
        // 旧版后台服务没有版本检查接口：保留可用的手动预览，不把升级过渡当成文件损坏。
        if (cause instanceof RpcError && cause.code === -32601) {
          return null;
        }
        throw cause;
      }
    },
  };
}
