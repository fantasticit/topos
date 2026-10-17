import type { IncomingMessage, ServerResponse } from 'node:http';

import type { createCollaborationStore } from '../store/collaboration-store.js';
import { CollaborationError } from '../store/errors.js';
import type { FileListOptions } from '../store/file-store.js';

type Store = ReturnType<typeof createCollaborationStore>;
type Body = Record<string, unknown>;

function stringOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new CollaborationError('INVALID_INPUT', `${name} 无效。`);
  }
  return value;
}

function contentOf(value: unknown): string {
  if (typeof value !== 'string') {
    throw new CollaborationError('INVALID_INPUT', '文件内容无效。');
  }
  return value;
}

function optionalParent(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  return stringOf(value, 'parentId');
}

function positiveInteger(value: unknown, name: string): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) {
    throw new CollaborationError('INVALID_INPUT', `${name} 无效。`);
  }
  return number;
}

function queryOf(url: URL): FileListOptions {
  const kind = url.searchParams.get('kind');
  if (kind !== null && kind !== 'file' && kind !== 'folder') {
    throw new CollaborationError('INVALID_KIND', '文件类型筛选无效。');
  }
  const sort = url.searchParams.get('sort');
  if (sort !== null && sort !== 'name' && sort !== 'modified' && sort !== 'size') {
    throw new CollaborationError('INVALID_SORT', '排序方式无效。');
  }
  return {
    parentId: url.searchParams.get('parentId'),
    query: url.searchParams.get('query') ?? '',
    ...(kind === null ? {} : { kind: kind as 'file' | 'folder' }),
    favoriteOnly: url.searchParams.get('favorite') === 'true',
    ...(sort === null ? {} : { sort: sort as 'name' | 'modified' | 'size' }),
    descending: url.searchParams.get('descending') !== 'false',
    page: url.searchParams.has('page') ? positiveInteger(url.searchParams.get('page'), 'page') : 1,
    pageSize: url.searchParams.has('pageSize')
      ? positiveInteger(url.searchParams.get('pageSize'), 'pageSize')
      : 50,
  };
}

export interface FileRouteContext {
  readonly store: Store;
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly userId: string;
  readonly path: readonly string[];
  readonly url: URL;
  readonly method: string;
  readonly bodyOf: (request: IncomingMessage) => Promise<Body>;
  readonly send: (response: ServerResponse, status: number, value: unknown) => void;
}

async function routeFileCollection(context: FileRouteContext): Promise<boolean> {
  const { store, request, response, userId, path, url, method, bodyOf, send } = context;
  if (path.length === 2 && method === 'GET') {
    send(response, 200, store.listFiles(userId, queryOf(url)));
    return true;
  }
  if (path.length === 2 && method === 'POST') {
    const body = await bodyOf(request);
    const parentId = optionalParent(body.parentId);
    const name = stringOf(body.name, 'name');
    if (body.kind === 'folder') {
      send(response, 201, store.createFolder(userId, parentId, name));
      return true;
    }
    if (body.kind !== 'file') {
      throw new CollaborationError('INVALID_KIND', '请选择文件或文件夹。');
    }
    const conflict = body.onConflict ?? 'error';
    if (
      conflict !== 'error' &&
      conflict !== 'replace' &&
      conflict !== 'keepBoth' &&
      conflict !== 'skip'
    ) {
      throw new CollaborationError('INVALID_CONFLICT', '同名文件处理方式无效。');
    }
    send(
      response,
      201,
      store.uploadFile(
        userId,
        parentId,
        name,
        stringOf(body.mediaType, 'mediaType'),
        contentOf(body.data),
        conflict,
      ),
    );
    return true;
  }
  return false;
}

async function routeFileItem(context: FileRouteContext): Promise<boolean> {
  const { store, request, response, userId, path, method, bodyOf, send } = context;
  const id = path[2];
  if (id === undefined) {
    return false;
  }
  if (path.length === 3 && method === 'GET') {
    send(response, 200, store.readFile(userId, id));
    return true;
  }
  if (path.length === 3 && method === 'PATCH') {
    const body = await bodyOf(request);
    if (body.favorite !== undefined && typeof body.favorite !== 'boolean') {
      throw new CollaborationError('INVALID_FAVORITE', '收藏状态无效。');
    }
    const change = {
      ...(body.name === undefined ? {} : { name: stringOf(body.name, 'name') }),
      ...(body.parentId === undefined ? {} : { parentId: optionalParent(body.parentId) }),
      ...(body.favorite === undefined ? {} : { favorite: body.favorite }),
    };
    send(response, 200, store.updateFile(userId, id, change as Parameters<Store['updateFile']>[2]));
    return true;
  }
  if (path.length === 3 && method === 'DELETE') {
    store.deleteFile(userId, id);
    send(response, 204, {});
    return true;
  }
  return false;
}

async function routeFileVersion(context: FileRouteContext): Promise<boolean> {
  const { store, request, response, userId, path, url, method, bodyOf, send } = context;
  const id = path[2];
  if (id === undefined) {
    return false;
  }
  if (path[3] === 'versions' && path.length === 4 && method === 'GET') {
    send(response, 200, store.fileVersions(userId, id));
    return true;
  }
  if (path[3] === 'content' && path.length === 4 && method === 'GET') {
    const version = url.searchParams.has('version')
      ? positiveInteger(url.searchParams.get('version'), 'version')
      : undefined;
    send(response, 200, store.fileContent(userId, id, version));
    return true;
  }
  if (path[3] === 'restore' && path.length === 4 && method === 'POST') {
    const body = await bodyOf(request);
    send(response, 200, store.restoreFile(userId, id, positiveInteger(body.version, 'version')));
    return true;
  }
  return false;
}

export async function routeFiles(context: FileRouteContext): Promise<boolean> {
  const { path } = context;
  if (path[0] !== 'v1' || path[1] !== 'files') {
    return false;
  }
  if (path.length === 2) {
    return routeFileCollection(context);
  }
  if (path.length === 3) {
    return routeFileItem(context);
  }
  if (path.length === 4) {
    return routeFileVersion(context);
  }
  return false;
}
