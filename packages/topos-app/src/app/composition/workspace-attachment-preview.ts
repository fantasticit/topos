import type { AttachmentPreviewPort } from '@/features/conversation/index.js';
import { imageMediaTypeOf } from '@/features/file-preview/index.js';
import type { WorkspaceBrowserPort } from '@/features/workspaces/model/index.js';

const IMAGE_MEDIA_TYPE = /^image\/[a-z0-9.+-]+$/u;

/** 沿用工作区文件预览的访问范围。自动缩略图最多读取一块；视频走可释放的流地址。 */
export function createWorkspaceAttachmentPreview(
  browser: WorkspaceBrowserPort,
  workspaceId: string,
  open?: (path: string) => void,
): AttachmentPreviewPort {
  return {
    ...(open === undefined ? {} : { open }),
    async read(path, signal) {
      const result = await browser.read(workspaceId, path, signal, { singleChunk: true });
      const token = result.mediaPreviewToken;
      if (token !== undefined) {
        const release = () => void browser.release?.(token).catch(() => undefined);
        if (!result.mediaType.startsWith('video/') || result.mediaPreviewUrl === undefined) {
          release();
          return undefined;
        }
        return { kind: 'video', url: result.mediaPreviewUrl, release };
      }
      const type = imageMediaTypeOf(result.mediaType, path);
      if (!IMAGE_MEDIA_TYPE.test(type) || result.bytes === '') {
        return undefined;
      }
      return { kind: 'image', url: `data:${type};base64,${result.bytes}` };
    },
  };
}
