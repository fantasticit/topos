import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

import { CollaborationError, type createCollaborationStore } from '../store/collaboration-store.js';
import type { Properties } from '../store/table-store.js';
import { attachRealtime } from './realtime.js';
import { routeFiles } from './file-routes.js';

type Store = ReturnType<typeof createCollaborationStore>;

export interface ServerOptions {
  readonly host?: string;
  readonly port?: number;
}

function send(response: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  response.end(body);
}

async function bodyOf(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk as Uint8Array);
    size += buffer.length;
    if (size > 12 * 1024 * 1024) {
      throw new CollaborationError('REQUEST_TOO_LARGE', '请求内容超过大小限制。');
    }
    chunks.push(buffer);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error('object expected');
    }
    return value as Record<string, unknown>;
  } catch {
    throw new CollaborationError('INVALID_JSON', '请求内容必须是 JSON 对象。');
  }
}

function stringOf(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new CollaborationError('INVALID_INPUT', `${field} 无效。`);
  }
  return value;
}

function numberOf(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new CollaborationError('INVALID_INPUT', `${field} 无效。`);
  }
  return value;
}

function objectOf(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new CollaborationError('INVALID_INPUT', `${field} 无效。`);
  }
  return value as Record<string, unknown>;
}

function userOf(store: Store, request: IncomingMessage): string {
  const header = request.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
    throw new CollaborationError('SESSION_INVALID', '请先登录后重试。');
  }
  return store.authenticate(header.slice(7));
}

function statusOf(error: CollaborationError): number {
  if (error.code === 'SESSION_INVALID' || error.code === 'LOGIN_FAILED') {
    return 401;
  }
  if (
    error.code.endsWith('FORBIDDEN') ||
    error.code.endsWith('READ_ONLY') ||
    error.code.endsWith('REQUIRED')
  ) {
    return 403;
  }
  if (
    error.code === 'VERSION_CONFLICT' ||
    error.code === 'OPERATION_REUSED' ||
    error.code === 'FILE_NAME_CONFLICT'
  ) {
    return 409;
  }
  if (error.code.endsWith('MISSING')) {
    return 404;
  }
  if (error.code === 'PAGE_NOT_PUBLISHED') {
    return 404;
  }
  if (error.code === 'REQUEST_TOO_LARGE' || error.code === 'PAGE_TOO_LARGE') {
    return 413;
  }
  return 400;
}

interface RouteContext {
  readonly store: Store;
  readonly live: ReturnType<typeof attachRealtime>;
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly userId: string;
  readonly pageId: string;
  readonly path: readonly string[];
  readonly url: URL;
  readonly method: string;
}

async function routePageContent(context: RouteContext): Promise<boolean> {
  const { method, path, request, response, userId, pageId, store, live } = context;
  if (method === 'GET' && path.length === 3) {
    send(response, 200, store.readPage(userId, pageId));
    return true;
  }
  if (method === 'POST' && path[3] === 'commits' && path.length === 4) {
    const body = await bodyOf(request);
    const committed = store.commitPage(
      userId,
      pageId,
      numberOf(body.baseVersion, 'baseVersion'),
      stringOf(body.operationId, 'operationId'),
      objectOf(body.changes, 'changes') as Record<string, string | null>,
    );
    live.version(pageId, committed.version);
    send(response, 200, committed);
    return true;
  }
  if (method === 'GET' && path[3] === 'versions' && path.length === 4) {
    send(response, 200, store.listVersions(userId, pageId));
    return true;
  }
  if (method === 'GET' && path[3] === 'versions' && path[4] !== undefined && path.length === 5) {
    send(response, 200, store.readVersion(userId, pageId, numberOf(Number(path[4]), 'version')));
    return true;
  }
  return false;
}

async function routePublications(context: RouteContext): Promise<boolean> {
  const { method, path, request, response, userId, pageId, store, live } = context;
  if (method === 'GET' && path[3] === 'publications' && path.length === 4) {
    send(response, 200, store.listPublications(userId, pageId));
    return true;
  }
  if (method === 'GET' && path[3] === 'published' && path.length === 4) {
    send(response, 200, store.readPublishedPage(userId, pageId));
    return true;
  }
  if (method === 'POST' && path[3] === 'publish' && path.length === 4) {
    const body = await bodyOf(request);
    const publication = store.publishPage(
      userId,
      pageId,
      numberOf(body.baseVersion, 'baseVersion'),
    );
    live.publication(pageId, publication.version);
    send(response, 200, publication);
    return true;
  }
  return false;
}

async function routeMembers(context: RouteContext): Promise<boolean> {
  const { method, path, request, response, userId, pageId, store, live } = context;
  if (method === 'GET' && path[3] === 'members' && path.length === 4) {
    send(response, 200, store.listMembers(userId, pageId));
    return true;
  }
  if (method === 'POST' && path[3] === 'members' && path.length === 4) {
    const body = await bodyOf(request);
    const invitedRole = stringOf(body.role, 'role');
    if (invitedRole !== 'reader' && invitedRole !== 'editor') {
      throw new CollaborationError('INVALID_ROLE', '邀请权限无效。');
    }
    store.invite(userId, pageId, stringOf(body.userId, 'userId'), invitedRole);
    live.membership(pageId);
    send(response, 204, {});
    return true;
  }
  if (method === 'DELETE' && path[3] === 'members' && path[4] !== undefined) {
    store.revoke(userId, pageId, path[4]);
    live.revoke(pageId, path[4]);
    live.membership(pageId);
    send(response, 204, {});
    return true;
  }
  return false;
}

async function routeInvitations(context: RouteContext): Promise<boolean> {
  const { method, path, request, response, userId, pageId, store } = context;
  if (path[3] !== 'invitations') {
    return false;
  }
  if (method === 'GET' && path.length === 4) {
    send(response, 200, store.pageInvitations(userId, pageId));
    return true;
  }
  if (method === 'DELETE' && path.length === 5 && path[4] !== undefined) {
    store.revokeInvitation(userId, pageId, path[4]);
    send(response, 204, {});
    return true;
  }
  if (method !== 'POST' || path.length !== 4) {
    return false;
  }
  const body = await bodyOf(request);
  const role = stringOf(body.role, 'role');
  if (role !== 'editor' && role !== 'reader') {
    throw new CollaborationError('INVALID_ROLE', '邀请权限无效。');
  }
  send(response, 201, store.inviteEmail(userId, pageId, stringOf(body.email, 'email'), role));
  return true;
}

async function routeComments(context: RouteContext): Promise<boolean> {
  const { method, path, request, response, userId, pageId, store, live } = context;
  if (method === 'GET' && path[3] === 'comments' && path.length === 4) {
    send(response, 200, store.comments(userId, pageId));
    return true;
  }
  if (method === 'POST' && path[3] === 'comments' && path.length === 4) {
    const body = await bodyOf(request);
    const comment = store.addComment(
      userId,
      pageId,
      stringOf(body.nodeId, 'nodeId'),
      stringOf(body.body, 'body'),
    );
    live.comment(pageId, comment.id);
    send(response, 201, comment);
    return true;
  }
  if (
    method === 'POST' &&
    path[3] === 'comments' &&
    path[4] !== undefined &&
    path[5] === 'resolve'
  ) {
    store.resolveComment(userId, pageId, path[4]);
    live.comment(pageId, path[4]);
    send(response, 204, {});
    return true;
  }
  return false;
}

async function routeRecord(
  context: RouteContext,
  tableId: string,
  recordId: string,
): Promise<boolean> {
  const { method, request, response, userId, pageId, store, live, url } = context;
  if (method === 'GET') {
    send(response, 200, store.getRecord(userId, pageId, tableId, recordId));
    return true;
  }
  if (method === 'PATCH') {
    const body = await bodyOf(request);
    const record = store.updateRecord(
      userId,
      pageId,
      tableId,
      recordId,
      numberOf(body.baseVersion, 'baseVersion'),
      objectOf(body.properties, 'properties') as Properties,
    );
    live.table(pageId, tableId);
    send(response, 200, record);
    return true;
  }
  if (method === 'DELETE') {
    store.deleteRecord(
      userId,
      pageId,
      tableId,
      recordId,
      numberOf(Number(url.searchParams.get('baseVersion')), 'baseVersion'),
    );
    live.table(pageId, tableId);
    send(response, 204, {});
    return true;
  }
  return false;
}

async function routeTableRecords(context: RouteContext, tableId: string): Promise<boolean> {
  const { method, path, request, response, userId, pageId, store, live, url } = context;
  if (method === 'GET' && path[5] === 'records' && path.length === 6) {
    const limit = url.searchParams.has('pageSize')
      ? numberOf(Number(url.searchParams.get('pageSize')), 'pageSize')
      : 50;
    send(
      response,
      200,
      store.queryRecords(userId, pageId, tableId, limit, url.searchParams.get('startCursor') ?? ''),
    );
    return true;
  }
  if (method === 'POST' && path[5] === 'records' && path.length === 6) {
    const body = await bodyOf(request);
    const record = store.addRecord(
      userId,
      pageId,
      tableId,
      objectOf(body.properties, 'properties') as Properties,
    );
    live.table(pageId, tableId);
    send(response, 201, record);
    return true;
  }
  if (path[5] === 'records' && path[6] !== undefined && path.length === 7) {
    return routeRecord(context, tableId, path[6]);
  }
  return false;
}

async function routeTables(context: RouteContext): Promise<boolean> {
  const { method, path, request, response, userId, pageId, store } = context;
  if (method === 'GET' && path[3] === 'tables' && path.length === 4) {
    send(response, 200, store.listTables(userId, pageId));
    return true;
  }
  if (method === 'POST' && path[3] === 'tables' && path.length === 4) {
    const body = await bodyOf(request);
    send(
      response,
      201,
      store.createTable(
        userId,
        pageId,
        stringOf(body.name, 'name'),
        objectOf(body.schema, 'schema') as Parameters<Store['createTable']>[3],
      ),
    );
    return true;
  }
  if (path[3] === 'tables' && path[4] !== undefined) {
    const tableId = path[4];
    if (method === 'GET' && path[5] === 'schema' && path.length === 6) {
      send(response, 200, store.getSchema(userId, pageId, tableId));
      return true;
    }
    return routeTableRecords(context, tableId);
  }
  return false;
}

async function routeCollections(
  store: Store,
  live: ReturnType<typeof attachRealtime>,
  request: IncomingMessage,
  response: ServerResponse,
  userId: string,
  method: string,
  url: URL,
  path: readonly string[],
): Promise<boolean> {
  if (method === 'GET' && url.pathname === '/v1/invitations') {
    send(response, 200, store.pendingInvitations(userId));
    return true;
  }
  if (
    method === 'POST' &&
    path[0] === 'v1' &&
    path[1] === 'invitations' &&
    path[3] === 'accept' &&
    path.length === 4
  ) {
    const pageId = store.acceptInvitation(userId, stringOf(path[2], 'invitationId'));
    live.membership(pageId);
    send(response, 204, {});
    return true;
  }
  if (method === 'GET' && url.pathname === '/v1/pages') {
    send(response, 200, store.listPages(userId));
    return true;
  }
  if (method === 'POST' && url.pathname === '/v1/pages') {
    const body = await bodyOf(request);
    send(
      response,
      201,
      store.createPage(
        userId,
        stringOf(body.title, 'title'),
        objectOf(body.files, 'files') as Record<string, string>,
        body.sourceArtifactId === undefined
          ? undefined
          : stringOf(body.sourceArtifactId, 'sourceArtifactId'),
      ),
    );
    return true;
  }
  return false;
}

async function route(
  store: Store,
  live: ReturnType<typeof attachRealtime>,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const method = request.method ?? 'GET';
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  const path = url.pathname.split('/').filter(Boolean);
  if (method === 'POST' && url.pathname === '/v1/login') {
    const body = await bodyOf(request);
    send(response, 200, {
      token: store.login(stringOf(body.email, 'email'), stringOf(body.password, 'password')),
    });
    return;
  }
  const userId = userOf(store, request);
  if (method === 'POST' && url.pathname === '/v1/logout') {
    const token = (request.headers.authorization as string).slice(7);
    store.logout(token);
    live.logout(token);
    send(response, 204, {});
    return;
  }
  if (await routeCollections(store, live, request, response, userId, method, url, path)) {
    return;
  }
  if (await routeFiles({ store, request, response, userId, path, url, method, bodyOf, send })) {
    return;
  }
  if (path[0] !== 'v1' || path[1] !== 'pages' || path[2] === undefined) {
    send(response, 404, { code: 'ROUTE_MISSING' });
    return;
  }
  const pageId = path[2];
  const context: RouteContext = {
    store,
    live,
    request,
    response,
    userId,
    pageId,
    path,
    url,
    method,
  };
  if (await routePageContent(context)) {
    return;
  }
  if (await routePublications(context)) {
    return;
  }
  if (await routeMembers(context)) {
    return;
  }
  if (await routeInvitations(context)) {
    return;
  }
  if (await routeComments(context)) {
    return;
  }
  if (await routeTables(context)) {
    return;
  }
  send(response, 404, { code: 'ROUTE_MISSING' });
}

export async function startCollaborationServer(store: Store, options: ServerOptions = {}) {
  const server = createServer((request, response) => {
    void route(store, live, request, response).catch((error: unknown) => {
      if (error instanceof CollaborationError) {
        send(response, statusOf(error), { code: error.code, message: error.message });
      } else {
        send(response, 500, { code: 'INTERNAL_ERROR', message: '服务暂时不可用，请稍后重试。' });
      }
    });
  });
  const live = attachRealtime(server, store);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, options.host ?? '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('服务未取得监听地址。');
  }
  return {
    url: `http://${address.address}:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        live.close();
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      }),
  };
}
