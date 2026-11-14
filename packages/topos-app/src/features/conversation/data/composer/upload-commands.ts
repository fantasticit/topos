/**
 * **把用户给的一份文件交给宿主。两条 RPC，一个落点**（`<工作区根>/uploads/`）。
 *
 * 两条不是并列的，**有路径就走路径**：
 *
 *  - `uploadFilePath` 交的是一条本机路径，宿主自己去读。桌面端有原生文件对话框时
 *    走这条，内容一个字节都不经过渲染层，与文件多大无关。
 *  - `uploadFile` 分块交内容。这是**没有原生对话框时的回退**（网页、开发服），
 *    以及粘贴与拖放——那两条拿到的本来就是 `File`，说不出自己在盘上的位置。
 *    每块编码后单独发送，整份文件不受控制面单消息大小约束。
 *
 * **落点两条都由宿主定**：名字里可以有 `../`，而"往哪写"从来不是渲染层说得出的事。
 * 回来的相对路径直接进消息里的芯片——模型据此拿到精确指向。
 *
 * **单独一份文件而不是继续摞在 `host-commands.ts` 里**：那个文件顶着 500 行的上限，
 * 而这两条本来就是一件事的两半，共用同一份回执解读。
 */
import { UPLOAD_CHUNK_BYTES } from '@topos/core/protocol';

import type { UploadFeedback } from '@/features/conversation/model/composer/attachments.js';
import { readFileBase64 } from '@/shared/lib/read-file-base64.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/** 把一份文件的内容交给宿主。 */
export async function uploadFile(
  bridge: HostBridge,
  file: File,
  workspaceId: string,
  feedback?: UploadFeedback,
): Promise<{ path: string } | undefined> {
  if (feedback?.signal.aborted === true) {
    return undefined;
  }
  const started = await bridge.call('workspace.upload.begin', {
    name: file.name,
    size: file.size,
    workspaceId,
  });
  const uploadId = uploadIdOf(started);
  if (uploadId === undefined) {
    throw new Error('无法开始上传附件，请重试。');
  }
  try {
    let index = 0;
    for (let offset = 0; offset < file.size; offset += UPLOAD_CHUNK_BYTES) {
      if (isCancelled(feedback)) {
        break;
      }
      const chunk = file.slice(offset, offset + UPLOAD_CHUNK_BYTES);
      const bytes = await readFileBase64(chunk);
      if (isCancelled(feedback)) {
        break;
      }
      if (bytes === undefined) {
        throw new Error('无法读取附件，请重新选择文件。');
      }
      await bridge.call('workspace.upload.append', { uploadId, index, bytes });
      if (!isCancelled(feedback)) {
        feedback?.onProgress(offset + chunk.size);
      }
      index += 1;
    }
    if (isCancelled(feedback)) {
      await bridge.call('workspace.upload.abort', { uploadId });
      return undefined;
    }
    feedback?.onFinalizing?.();
    return savedPathOf(await bridge.call('workspace.upload.finish', { uploadId }));
  } catch (error) {
    await bridge.call('workspace.upload.abort', { uploadId }).catch(() => undefined);
    throw error;
  }
}

function isCancelled(feedback: UploadFeedback | undefined): boolean {
  return feedback?.signal.aborted === true;
}

function uploadIdOf(reply: unknown): string | undefined {
  if (typeof reply !== 'object' || reply === null) {
    return undefined;
  }
  const uploadId = (reply as { uploadId?: unknown }).uploadId;
  return typeof uploadId === 'string' && uploadId !== '' ? uploadId : undefined;
}

/**
 * 把用户在**系统文件对话框**里挑的那条路径交给宿主，由它自己去读。
 *
 * 原生路径无需经过渲染层读取或编码，优先使用它可省去分块传输。
 *
 * 交的是"读哪一份"，不是"写到哪儿去"：落点仍旧由宿主算。
 */
export async function uploadFilePath(
  bridge: HostBridge,
  source: string,
  workspaceId: string,
): Promise<{ path: string } | undefined> {
  return savedPathOf(await bridge.call('workspace.upload-path', { source, workspaceId }));
}

/** 两条共用的回执解读：**拿不到一条非空路径就当没落成**，由调用方决定不插芯片。 */
function savedPathOf(reply: unknown): { path: string } | undefined {
  if (typeof reply !== 'object' || reply === null) {
    return undefined;
  }
  const path = (reply as { path?: unknown }).path;
  return typeof path === 'string' && path !== '' ? { path } : undefined;
}
