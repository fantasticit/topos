import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { constants, type BigIntStats } from 'node:fs';
import path from 'node:path';
import { containsPath } from '@topos/core';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';

export const WORKSPACE_BROWSER_PAGE_SIZE = 200;
export const WORKSPACE_PREVIEW_MAX_BYTES = 8 * 1024 * 1024;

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

function mediaTypeOf(name: string): string {
  const ext = path.extname(name).toLowerCase();
  const types: Record<string, string> = {
    '.md': 'text/markdown',
    '.markdown': 'text/markdown',
    '.html': 'text/html',
    '.htm': 'text/html',
    '.pdf': 'application/pdf',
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

async function openPreviewFile(root: string, relative: string) {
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
  maxBytes = WORKSPACE_PREVIEW_MAX_BYTES,
) {
  const { target, file, info } = await openPreviewFile(root, relative);
  try {
    if (info.size > BigInt(maxBytes)) {
      throw new HostError(
        'WORKSPACE_BROWSER_TOO_LARGE',
        '文件超过预览大小限制。请使用工作区菜单中的「打开文件夹」，在本机应用中查看。',
      );
    }
    const bytes = await file.readFile();
    if (bytes.byteLength > maxBytes) {
      throw new HostError(
        'WORKSPACE_BROWSER_TOO_LARGE',
        '文件超过预览大小限制。请使用工作区菜单中的「打开文件夹」，在本机应用中查看。',
      );
    }
    return {
      name: path.basename(target),
      mediaType: mediaTypeOf(target),
      bytes: bytes.toString('base64'),
      revision: revisionOf(info),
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
) {
  const workspace = await host.workspaceOf(workspaceId);
  return readWorkspacePreview(workspace.scope.root, relative);
}

export async function readWorkspacePreviewRevisionFor(
  host: ToposHost,
  workspaceId: string,
  relative: string,
): Promise<string> {
  const workspace = await host.workspaceOf(workspaceId);
  return readWorkspacePreviewRevision(workspace.scope.root, relative);
}
