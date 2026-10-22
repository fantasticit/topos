import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { constants, type BigIntStats } from 'node:fs';
import path from 'node:path';
import { containsPath } from '@topos/core';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';

export const WORKSPACE_BROWSER_PAGE_SIZE = 200;
export const WORKSPACE_PREVIEW_CHUNK_BYTES = 3 * 1024 * 1024;

export interface BrowserEntry {
  readonly name: string;
  readonly path: string;
  readonly kind: 'directory' | 'file' | 'link' | 'other';
}

export interface BrowserListing {
  readonly entries: readonly BrowserEntry[];
  readonly nextOffset: number | null;
}

function segmentsOf(relative: string): string[] {
  if (relative === '') {
    return [];
  }
  const segments = relative.split('/');
  if (
    path.isAbsolute(relative) ||
    segments.some((part) => part === '' || part === '.' || part === '..' || part.includes('\\'))
  ) {
    throw new HostError('INVALID_PARAMS', '无法打开文件：路径不属于当前工作区。', {
      rpcCode: -32602,
    });
  }
  return segments;
}

async function confinedPath(root: string, relative: string): Promise<string> {
  const base = await realpath(root);
  let target = base;
  for (const segment of segmentsOf(relative)) {
    target = path.join(target, segment);
    const info = await lstat(target);
    if (info.isSymbolicLink()) {
      throw new HostError(
        'WORKSPACE_BROWSER_LINK',
        '无法打开符号链接。请选择工作区内的普通文件或目录。',
      );
    }
  }
  // 并发改名仍可能发生；再次解析可挡住在逐段检查之后已变成外部软链的路径。
  if (!containsPath(base, await realpath(target))) {
    throw new HostError('WORKSPACE_BROWSER_OUTSIDE', '无法打开文件：路径不属于当前工作区。');
  }
  return target;
}

function kindOf(entry: { isDirectory(): boolean; isFile(): boolean; isSymbolicLink(): boolean }) {
  if (entry.isDirectory()) {
    return 'directory' as const;
  }
  if (entry.isFile()) {
    return 'file' as const;
  }
  if (entry.isSymbolicLink()) {
    return 'link' as const;
  }
  return 'other' as const;
}

export async function listWorkspaceDirectory(
  root: string,
  relative: string,
  offset: number,
  pageSize = WORKSPACE_BROWSER_PAGE_SIZE,
): Promise<BrowserListing> {
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > WORKSPACE_BROWSER_PAGE_SIZE
  ) {
    throw new HostError('INVALID_PARAMS', '无法读取目录：分页参数无效。', { rpcCode: -32602 });
  }
  const directory = await confinedPath(root, relative);
  if (!(await lstat(directory)).isDirectory()) {
    throw new HostError('WORKSPACE_BROWSER_NOT_DIRECTORY', '无法展开此项：它不是目录。');
  }
  const entries = await readdir(directory, { withFileTypes: true });
  // 为稳定分页仍须排序整层目录；只对当前页中 d_type 未知的项目做 lstat。
  // 网络盘上的未知类型排在末尾，避免为排序触发整层目录的元数据读取。
  const order = { directory: 0, file: 1, link: 2, other: 3 };
  entries.sort((a, b) => order[kindOf(a)] - order[kindOf(b)] || a.name.localeCompare(b.name));
  const selected = entries.slice(offset, offset + pageSize);
  const rows = await Promise.all(
    selected.map(async (entry): Promise<BrowserEntry> => {
      const child = path.join(directory, entry.name);
      const type = kindOf(entry);
      const kind = type === 'other' ? kindOf(await lstat(child)) : type;
      return { name: entry.name, path: [...segmentsOf(relative), entry.name].join('/'), kind };
    }),
  );
  return {
    entries: rows,
    nextOffset: offset + pageSize < entries.length ? offset + pageSize : null,
  };
}

export function workspaceMediaTypeOf(name: string): string {
  const ext = path.extname(name).toLowerCase();
  const types: Record<string, string> = {
    '.md': 'text/markdown',
    '.markdown': 'text/markdown',
    '.html': 'text/html',
    '.htm': 'text/html',
    '.pdf': 'application/pdf',
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.ogv': 'video/ogg',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.wav': 'audio/wav',
    '.oga': 'audio/ogg',
    '.ogg': 'audio/ogg',
    '.flac': 'audio/flac',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.json': 'application/json',
  };
  return types[ext] ?? 'application/octet-stream';
}

function revisionOf(info: BigIntStats): string {
  return `${String(info.mtimeNs)}:${String(info.ctimeNs)}:${String(info.size)}:${String(info.ino)}`;
}

export async function openPreviewFile(root: string, relative: string) {
  if (relative === '') {
    throw new HostError('INVALID_PARAMS', '请选择要预览的文件。');
  }
  const target = await confinedPath(root, relative);
  const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat({ bigint: true });
    if (!info.isFile()) {
      throw new HostError('WORKSPACE_BROWSER_NOT_FILE', '无法预览此项：请选择普通文件。');
    }
    return { target, file, info };
  } catch (cause) {
    await file.close();
    throw cause;
  }
}

export async function readWorkspacePreviewRevision(
  root: string,
  relative: string,
): Promise<string> {
  const { file, info } = await openPreviewFile(root, relative);
  try {
    return revisionOf(info);
  } finally {
    await file.close();
  }
}

export async function readWorkspacePreview(
  root: string,
  relative: string,
  chunkBytes = WORKSPACE_PREVIEW_CHUNK_BYTES,
  offset = 0,
) {
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(chunkBytes) ||
    chunkBytes <= 0
  ) {
    throw new HostError('INVALID_PARAMS', '预览读取位置无效。', { rpcCode: -32602 });
  }
  const { target, file, info } = await openPreviewFile(root, relative);
  try {
    if (BigInt(offset) > info.size) {
      throw new HostError('INVALID_PARAMS', '预览读取位置超出文件。', { rpcCode: -32602 });
    }
    const length = Number(
      BigInt(chunkBytes) < info.size - BigInt(offset)
        ? BigInt(chunkBytes)
        : info.size - BigInt(offset),
    );
    const chunk = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const result = await file.read(chunk, read, length - read, offset + read);
      if (result.bytesRead === 0) {
        throw new HostError('WORKSPACE_BROWSER_CHANGED', '文件在读取时发生变化，请重新预览。');
      }
      read += result.bytesRead;
    }
    if (revisionOf(await file.stat({ bigint: true })) !== revisionOf(info)) {
      throw new HostError('WORKSPACE_BROWSER_CHANGED', '文件在读取时发生变化，请重新预览。');
    }
    const next = offset + read;
    return {
      name: path.basename(target),
      mediaType: workspaceMediaTypeOf(target),
      bytes: chunk.toString('base64'),
      revision: revisionOf(info),
      nextOffset: BigInt(next) < info.size ? next : null,
    };
  } finally {
    await file.close();
  }
}

export async function listWorkspaceDirectoryFor(
  host: ToposHost,
  workspaceId: string,
  relative: string,
  offset: number,
) {
  const workspace = await host.workspaceOf(workspaceId);
  return listWorkspaceDirectory(workspace.scope.root, relative, offset);
}

export async function readWorkspacePreviewFor(
  host: ToposHost,
  workspaceId: string,
  relative: string,
  offset = 0,
) {
  const workspace = await host.workspaceOf(workspaceId);
  const { file, info, target } = await openPreviewFile(workspace.scope.root, relative);
  try {
    const mediaType = workspaceMediaTypeOf(target);
    if (mediaType.startsWith('audio/') || mediaType.startsWith('video/')) {
      if (offset !== 0) {
        throw new HostError('INVALID_PARAMS', '预览读取位置无效。', { rpcCode: -32602 });
      }
      if (info.size === 0n) {
        return { name: path.basename(target), mediaType, bytes: '', revision: revisionOf(info) };
      }
      const { grantMediaPreview } = await import('./media-preview.js');
      return {
        name: path.basename(target),
        mediaType,
        bytes: '',
        mediaPreviewToken: grantMediaPreview(host, workspace.scope.root, relative),
        revision: revisionOf(info),
      };
    }
  } finally {
    await file.close();
  }
  return readWorkspacePreview(
    workspace.scope.root,
    relative,
    WORKSPACE_PREVIEW_CHUNK_BYTES,
    offset,
  );
}

export async function readWorkspacePreviewRevisionFor(
  host: ToposHost,
  workspaceId: string,
  relative: string,
): Promise<string> {
  const workspace = await host.workspaceOf(workspaceId);
  return readWorkspacePreviewRevision(workspace.scope.root, relative);
}
