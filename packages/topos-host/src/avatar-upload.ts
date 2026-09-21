/** 自建 Agent 与小队的头像进入内容寻址对象库，不写入可被并发换链的工作区目录。 */
import path from 'node:path';

import { isSafePathSegment } from '@topos/core';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';

type Workspace = Awaited<ReturnType<ToposHost['workspaceOf']>>;

const UPLOAD_TYPES: ReadonlyMap<string, string> = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/webp', '.webp'],
]);
const MAX_BYTES = 512 * 1024;
const BLOB_PREFIX = 'topos-blob-';
const VERSIONED_BLOB_PREFIX = `${BLOB_PREFIX}v1-`;
const LEGACY_LOCATOR = /^[0-9a-f]{64}$/;
const BASE64URL = /^[A-Za-z0-9_-]*$/;

interface Saved {
  readonly avatar: string;
}

function segmentOf(value: string, label: string): string {
  if (!isSafePathSegment(value)) {
    throw new HostError('INVALID_PARAMS', `${label}不合法：${value}`, { rpcCode: -32602 });
  }
  return value;
}

function uploadOf(mediaType: string, base64Bytes: string): { ext: string; bytes: Buffer } {
  const ext = UPLOAD_TYPES.get(mediaType);
  if (ext === undefined) {
    throw new HostError('INVALID_PARAMS', '不支持的图片格式；请改用 PNG、JPEG 或 WebP。', {
      rpcCode: -32602,
    });
  }
  const bytes = Buffer.from(base64Bytes, 'base64');
  if (bytes.byteLength > MAX_BYTES) {
    throw new HostError('INVALID_PARAMS', '图片超过 512 KB，请先压缩后重试。', {
      rpcCode: -32602,
    });
  }
  return { ext, bytes };
}

function managedName(locator: string, ext: string): string {
  const encoded = Buffer.from(locator, 'utf16le').toString('base64url');
  return `${VERSIONED_BLOB_PREFIX}${encoded}${ext}`;
}

/** 自建 Agent 的头像引用仍保持 `avatars/<文件名>` 这一既有配置形状。 */
export async function saveAgentAvatar(
  workspace: Workspace,
  id: string,
  mediaType: string,
  base64Bytes: string,
): Promise<Saved> {
  segmentOf(id, 'Agent 标识');
  const upload = uploadOf(mediaType, base64Bytes);
  const stored = await workspace.process.blobs.put(upload.bytes);
  return { avatar: `avatars/${managedName(stored.locator, upload.ext)}` };
}

/** 自建小队的头像引用仍是相对该小队目录的一段文件名。 */
export async function saveTeamAvatar(
  workspace: Workspace,
  name: string,
  mediaType: string,
  base64Bytes: string,
): Promise<Saved> {
  segmentOf(name, '小队名称');
  const upload = uploadOf(mediaType, base64Bytes);
  const stored = await workspace.process.blobs.put(upload.bytes);
  return { avatar: managedName(stored.locator, upload.ext) };
}

/** 工作区头像引用若由本宿主管理，回出其中不透明的对象定位符。 */
export function managedAvatarLocator(relative: string): string | undefined {
  const filename = path.posix.basename(relative);
  const ext = path.posix.extname(filename);
  if (filename.startsWith(VERSIONED_BLOB_PREFIX)) {
    const encoded = filename.slice(VERSIONED_BLOB_PREFIX.length, filename.length - ext.length);
    if (!BASE64URL.test(encoded)) {
      return undefined;
    }
    const locator = Buffer.from(encoded, 'base64url').toString('utf16le');
    return Buffer.from(locator, 'utf16le').toString('base64url') === encoded ? locator : undefined;
  }
  if (!filename.startsWith(BLOB_PREFIX)) {
    return undefined;
  }
  const locator = filename.slice(BLOB_PREFIX.length, filename.length - ext.length);
  return LEGACY_LOCATOR.test(locator) ? locator : undefined;
}
