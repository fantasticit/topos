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
    async read(workspaceId, path, signal, options) {
      type Preview = Awaited<ReturnType<WorkspaceBrowserPort['read']>>;
      const chunks: string[] = [];
      let offset = 0;
      let first: Preview | undefined;
      for (;;) {
        signal?.throwIfAborted();
        const chunk = (await bridge.call('workspace.browser.read', {
          workspaceId,
          path,
          ...(offset === 0 ? {} : { offset }),
        })) as Preview & { readonly nextOffset?: number | null };
        if (signal?.aborted && chunk.mediaPreviewToken !== undefined) {
          await bridge.call('workspace.browser.release', { token: chunk.mediaPreviewToken });
        }
        signal?.throwIfAborted();
        if (chunk.mediaPreviewToken !== undefined) {
          if (bridge.previewOrigin === undefined) {
            await bridge.call('workspace.browser.release', { token: chunk.mediaPreviewToken });
            throw new Error('媒体预览地址不可用，请重试。');
          }
          return {
            ...chunk,
            mediaPreviewUrl: `${bridge.previewOrigin}/media-preview/${encodeURIComponent(chunk.mediaPreviewToken)}`,
          };
        }
        if (
          first !== undefined &&
          (chunk.revision !== first.revision ||
            chunk.mediaType !== first.mediaType ||
            chunk.name !== first.name)
        ) {
          throw new Error('文件在读取时发生变化，请重新预览。');
        }
        first ??= chunk;
        const next = chunk.nextOffset;
        if (
          next !== null &&
          next !== undefined &&
          (!Number.isSafeInteger(next) || next <= offset || chunk.bytes.endsWith('='))
        ) {
          throw new Error('文件预览分块无效，请重试。');
        }
        chunks.push(chunk.bytes);
        if (next === null || next === undefined) {
          return { ...first, bytes: chunks.join('') };
        }
        if (options?.singleChunk === true) {
          throw new RangeError('文件超出缩略图预览大小限制。');
        }
        offset = next;
      }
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
    async release(token) {
      await bridge.call('workspace.browser.release', { token });
    },
  };
}

/**
 * 正文里写成绝对路径的链接：请宿主换算成工作区相对路径，不在工作区内时宿主拒绝
 * （用户裁决 3，topos-workspace-file-links design.md D3）。界面始终拿不到工作区根目录。
 */
export async function locateWorkspaceFile(
  bridge: HostBridge,
  workspaceId: string,
  absolute: string,
): Promise<string> {
  const located = (await bridge.call('workspace.browser.locate', {
    workspaceId,
    path: absolute,
  })) as { readonly path: string };
  return located.path;
}
