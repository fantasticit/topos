import path from 'node:path';

import type { ConnectorAttachment, ConnectorMediaKind } from './types.js';

const MAX_FILES = 10;
const MAX_FILE_BYTES = 100 * 1024 * 1024;

const MEDIA_TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.csv': 'text/csv',
};

export interface OutboundFilePort {
  resolveFile(workspaceId: string, ref: string): Promise<string>;
  statFile(file: string): Promise<{ readonly file: boolean; readonly bytes: number }>;
  readFile(file: string): Promise<Uint8Array>;
  storeBlob(content: Uint8Array): Promise<{ readonly locator: string; readonly bytes: number }>;
}

export function outboundFileRefs(value: unknown): readonly string[] | undefined {
  if (value === undefined) {
    return [];
  }
  if (
    !Array.isArray(value) ||
    value.length > MAX_FILES ||
    value.some((one) => typeof one !== 'string' || one.trim() === '')
  ) {
    return undefined;
  }
  return value as string[];
}

export async function outboundAttachments(
  port: OutboundFilePort,
  workspaceId: string,
  refs: readonly string[],
  supported: readonly ConnectorMediaKind[],
): Promise<readonly ConnectorAttachment[]> {
  const attachments: ConnectorAttachment[] = [];
  for (const ref of refs) {
    const file = await port.resolveFile(workspaceId, ref);
    const info = await port.statFile(file);
    if (!info.file || info.bytes > MAX_FILE_BYTES) {
      throw new Error('附件必须是工作区内不超过 100 MB 的普通文件。');
    }
    const mediaType = mediaTypeOf(file);
    if (!supported.includes(mediaKindOf(mediaType))) {
      throw new Error('当前连接器不支持发送该类型的附件。');
    }
    const stored = await port.storeBlob(await port.readFile(file));
    attachments.push({
      locator: stored.locator,
      bytes: stored.bytes,
      mediaType,
      name: path.basename(file),
    });
  }
  return attachments;
}

function mediaTypeOf(file: string): string {
  return MEDIA_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

function mediaKindOf(mediaType: string): ConnectorMediaKind {
  if (mediaType.startsWith('image/')) {
    return 'image';
  }
  if (mediaType.startsWith('video/')) {
    return 'video';
  }
  if (mediaType.startsWith('audio/')) {
    return 'audio';
  }
  return 'file';
}
