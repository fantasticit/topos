import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { constants, type BigIntStats } from 'node:fs';
import path from 'node:path';
import { containsPath } from '@topos/core';

import { HostError, isHostError } from './errors.js';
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

const OUTSIDE_MESSAGE = '无法打开文件：路径不属于当前工作区。';
const NOT_FOUND_MESSAGE = '未找到该项：它可能已被移动、重命名或删除。请刷新目录后重试。';

/**
 * 「不存在」翻成宿主自己的错误码。
 *
 * Node 原生的 `ENOENT` 消息里带着本机绝对路径（`lstat '/Users/…'`），`control.ts` 的 `failure`
 * 会把非 `HostError` 的消息原样回给界面——所以必须在这里截住，不能指望下游去剥。
 */
function notFoundOr(cause: unknown): unknown {
  const code = (cause as { code?: unknown } | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR'
    ? new HostError('WORKSPACE_BROWSER_NOT_FOUND', NOT_FOUND_MESSAGE)
    : cause;
}

async function confinedPath(root: string, relative: string): Promise<string> {
  try {
    return await confinedPathUnchecked(root, relative);
  } catch (cause) {
    throw notFoundOr(cause);
  }
}

async function confinedPathUnchecked(root: string, relative: string): Promise<string> {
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
    throw new HostError('WORKSPACE_BROWSER_OUTSIDE', OUTSIDE_MESSAGE);
  }
  return target;
}

/** 绝对路径词法上相对某个根的位置；落在根外（含根本身之外的 `..`）回 `undefined`。 */
function lexicalRelative(base: string, absolute: string): string | undefined {
  const relative = path.relative(base, absolute);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return undefined;
  }
  return relative.split(path.sep).join('/');
}

/**
 * 正文里写成绝对路径的链接：换算成工作区相对路径，或拒绝（用户裁决 3，design.md D3）。
 *
 * 界面拿不到工作区根目录（`workspace.reveal` 那条既有裁决），所以「在不在工作区里」只能在这里判。
 * 三道闸，**最后一道与读取是同一个 `confinedPath`**，不另写一份：
 *
 *  1. 词法：`path.resolve` 消掉 `..` 后，相对「登记的根」或「根的 realpath」求相对路径——macOS 上
 *     `/var/…` 与 `/private/var/…` 两种写法都是同一个工作区；
 *  2. realpath 复验：文件在时，它的真实位置必须仍在根的真实位置之内——工作区里一条指向外面的
 *     符号链接在这里按「越界」拒绝；
 *  3. `confinedPath`：逐段拒绝符号链接（工作区内互指的也拒，与读取一致），再复验一次。
 *
 * 文件不存在时照回相对路径：随后的读取会给出 `WORKSPACE_BROWSER_NOT_FOUND`，界面与相对路径链接
 * 指向不存在文件时走同一条（UX-03）。
 */
export async function locateInWorkspace(root: string, absolute: string): Promise<string> {
  if (!path.isAbsolute(absolute)) {
    throw new HostError('INVALID_PARAMS', '无法打开文件：路径格式无效。', { rpcCode: -32602 });
  }
  const resolved = path.resolve(absolute);
  const base = await realpath(root);
  const relative = lexicalRelative(root, resolved) ?? lexicalRelative(base, resolved);
  if (relative === undefined) {
    throw new HostError('WORKSPACE_BROWSER_OUTSIDE', OUTSIDE_MESSAGE);
  }
  if (relative === '') {
    throw new HostError('WORKSPACE_BROWSER_NOT_FILE', '无法预览此项：请选择普通文件。');
  }
  const real = await realpath(resolved).catch((cause: unknown) => {
    const error = notFoundOr(cause);
    if (isHostError(error)) {
      return undefined;
    }
    throw error;
  });
  if (real !== undefined && !containsPath(base, real)) {
    throw new HostError('WORKSPACE_BROWSER_OUTSIDE', OUTSIDE_MESSAGE);
  }
  try {
    await confinedPath(root, relative);
  } catch (cause) {
    if (!(isHostError(cause) && cause.code === 'WORKSPACE_BROWSER_NOT_FOUND')) {
      throw cause;
    }
  }
  return relative;
}

export async function locateInWorkspaceFor(host: ToposHost, workspaceId: string, absolute: string) {
  const workspace = await host.workspaceOf(workspaceId);
  return { path: await locateInWorkspace(workspace.scope.root, absolute) };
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
  // 逐段检查与打开之间文件仍可能被删：同样不许把带路径的系统原文透出去。
  const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW).catch((cause) => {
    throw notFoundOr(cause);
  });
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
