import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { resolveWithinWorkspace } from '@topos/core';
import type { ConnectorAttachment, ConnectorMediaKind } from '@topos/plugin-assistant-channels';

import type { ToposHost } from '../host.js';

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

export function connectorFileRefs(value: unknown): readonly string[] | undefined {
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

export async function connectorAttachments(
  host: ToposHost,
  workspaceId: string,
  refs: readonly string[],
  supported: readonly ConnectorMediaKind[],
): Promise<readonly ConnectorAttachment[]> {
  const workspace = await host.workspaceOf(workspaceId);
  const attachments: ConnectorAttachment[] = [];
  for (const ref of refs) {
    const at = resolveWithinWorkspace(workspace.scope.root, ref, host.process.pathResolver);
    const info = await stat(at);
    if (!info.isFile() || info.size > MAX_FILE_BYTES) {
      throw new Error('附件必须是工作区内不超过 100 MB 的普通文件。');
    }
    const mediaType = mediaTypeOf(at);
    if (!supported.includes(mediaKindOf(mediaType))) {
      throw new Error('当前连接器不支持发送该类型的附件。');
    }
    const stored = await host.process.blobs.put(await readFile(at));
    attachments.push({
      locator: stored.locator,
      bytes: stored.bytes,
      mediaType,
      name: path.basename(at),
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
