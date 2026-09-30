import { Buffer } from 'node:buffer';

import { ControlError, requiredString } from '@topos/core/plugin-control';
import { isSafePathSegment, type WorkspaceContext } from '@topos/core';

const UPLOAD_TYPES: ReadonlyMap<string, string> = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/webp', '.webp'],
]);
const MAX_BYTES = 512 * 1024;
const BLOB_PREFIX = 'topos-blob-v1-';

function uploadOf(params: Record<string, unknown>): { ext: string; bytes: Buffer } {
  const mediaType = requiredString(params, 'mediaType');
  const ext = UPLOAD_TYPES.get(mediaType);
  if (ext === undefined) {
    throw new ControlError('INVALID_PARAMS', '不支持的图片格式；请改用 PNG、JPEG 或 WebP。', {
      rpcCode: -32602,
    });
  }
  const bytes = Buffer.from(requiredString(params, 'bytes'), 'base64');
  if (bytes.byteLength > MAX_BYTES) {
    throw new ControlError('INVALID_PARAMS', '图片超过 512 KB，请先压缩后重试。', {
      rpcCode: -32602,
    });
  }
  return { ext, bytes };
}

/** 将头像写入内容寻址对象库，并返回现有档案协议使用的不透明引用。 */
export async function saveAgentAvatar(
  workspace: WorkspaceContext,
  id: string,
  params: Record<string, unknown>,
): Promise<string> {
  if (!isSafePathSegment(id)) {
    throw new ControlError('INVALID_PARAMS', `Agent 标识不合法：${id}`, { rpcCode: -32602 });
  }
  const upload = uploadOf(params);
  const stored = await workspace.process.blobs.put(upload.bytes);
  const encoded = Buffer.from(stored.locator, 'utf16le').toString('base64url');
  return `avatars/${BLOB_PREFIX}${encoded}${upload.ext}`;
}

/** 小队头像相对自己的配置目录存放，因此引用不带 `avatars/` 前缀。 */
export async function saveTeamAvatar(
  workspace: WorkspaceContext,
  name: string,
  params: Record<string, unknown>,
): Promise<string> {
  if (!isSafePathSegment(name)) {
    throw new ControlError('INVALID_PARAMS', `小队名称不合法：${name}`, { rpcCode: -32602 });
  }
  const upload = uploadOf(params);
  const stored = await workspace.process.blobs.put(upload.bytes);
  const encoded = Buffer.from(stored.locator, 'utf16le').toString('base64url');
  return `${BLOB_PREFIX}${encoded}${upload.ext}`;
}
