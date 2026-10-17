import { ControlError, requiredString } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

import { collabClient, type createCollabClient } from './collab-client.js';
import { libraryForControl, retrieveArtifact, workspaceIdOf } from './library-query.js';
import { FILE_CONTROL_HANDLERS } from './file-control.js';

type Client = ReturnType<typeof createCollabClient>;
type Params = Record<string, unknown>;
type Handler = (
  client: Client,
  context: PluginControlContext,
  params: Params,
  key: string,
) => Promise<unknown>;

function pagePath(params: Params): string {
  return `/v1/pages/${encodeURIComponent(requiredString(params, 'pageId'))}`;
}

function tablePath(params: Params): string {
  return `${pagePath(params)}/tables/${encodeURIComponent(requiredString(params, 'tableId'))}`;
}

function recordPath(params: Params): string {
  return `${tablePath(params)}/records/${encodeURIComponent(requiredString(params, 'recordId'))}`;
}

function numberParam(params: Params, name: string): number {
  const value = params[name];
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new ControlError('INVALID_PARAMS', `${name} 必须是整数。`);
  }
  return value;
}

const handlers: Readonly<Record<string, Handler>> = {
  ...FILE_CONTROL_HANDLERS,
  async 'collab.login'(client, _context, params, key) {
    await client.login(
      key,
      requiredString(params, 'url'),
      requiredString(params, 'email'),
      requiredString(params, 'password'),
    );
    return client.status(key);
  },
  async 'collab.status'(client, _context, _params, key) {
    return client.status(key);
  },
  async 'collab.disconnect'(client, _context, _params, key) {
    await client.disconnect(key);
    return client.status(key);
  },
  async 'collab.watch'(client, _context, params, key) {
    client.watch(key, requiredString(params, 'pageId'));
    return { watching: true };
  },
  async 'collab.unwatch'(client, _context, params, key) {
    client.unwatch(key, requiredString(params, 'pageId'));
    return { watching: false };
  },
  async 'collab.cursor'(client, _context, params, key) {
    client.cursor(
      key,
      requiredString(params, 'pageId'),
      requiredString(params, 'nodeId'),
      numberParam(params, 'offset'),
      params.endOffset === undefined ? undefined : numberParam(params, 'endOffset'),
    );
    return null;
  },
  async 'collab.pages'(client, context, _params, key) {
    return client.request(key, 'GET', '/v1/pages', undefined, context.signal);
  },
  async 'collab.create-from-artifact'(client, context, params, key) {
    const workspaceId = workspaceIdOf(context, params);
    const payload = await retrieveArtifact(
      context,
      libraryForControl(context, workspaceId),
      requiredString(params, 'id'),
      false,
    );
    if (!/\.html?$/iu.test(payload.name) && !payload.mediaType.startsWith('text/html')) {
      throw new ControlError('COLLAB_HTML_REQUIRED', '只能从 HTML 文件创建协作页面。');
    }
    return client.request(
      key,
      'POST',
      '/v1/pages',
      {
        title: payload.name,
        files: { 'index.html': Buffer.from(payload.bytes, 'base64').toString('utf8') },
        sourceArtifactId: requiredString(params, 'id'),
      },
      context.signal,
    );
  },
  async 'collab.files.from-artifact'(client, context, params, key) {
    const workspaceId = workspaceIdOf(context, params);
    const payload = await retrieveArtifact(
      context,
      libraryForControl(context, workspaceId),
      requiredString(params, 'id'),
      false,
    );
    if (Buffer.from(payload.bytes, 'base64').length > 8 * 1024 * 1024) {
      throw new ControlError('FILE_TOO_LARGE', '产物超过 8 MB，请在本地缩小后重试。');
    }
    const onConflict = params.onConflict ?? 'error';
    if (onConflict !== 'error' && onConflict !== 'replace' && onConflict !== 'keepBoth') {
      throw new ControlError('INVALID_PARAMS', '同名文件处理方式无效。');
    }
    return client.request(
      key,
      'POST',
      '/v1/files',
      {
        kind: 'file',
        parentId: params.parentId === undefined ? null : requiredString(params, 'parentId'),
        name: payload.name,
        mediaType: payload.mediaType,
        data: payload.bytes,
        onConflict,
      },
      context.signal,
    );
  },
  async 'collab.page'(client, context, params, key) {
    return client.request(key, 'GET', pagePath(params), undefined, context.signal);
  },
  async 'collab.commit'(client, context, params, key) {
    const changes = params.changes;
    if (typeof changes !== 'object' || changes === null || Array.isArray(changes)) {
      throw new ControlError('INVALID_PARAMS', '页面变更无效。');
    }
    return client.request(
      key,
      'POST',
      `${pagePath(params)}/commits`,
      {
        baseVersion: numberParam(params, 'baseVersion'),
        operationId: requiredString(params, 'operationId'),
        changes,
      },
      context.signal,
    );
  },
  async 'collab.members'(client, context, params, key) {
    return client.request(key, 'GET', `${pagePath(params)}/members`, undefined, context.signal);
  },
  async 'collab.member-role'(client, context, params, key) {
    return client.request(
      key,
      'POST',
      `${pagePath(params)}/members`,
      { userId: requiredString(params, 'userId'), role: requiredString(params, 'role') },
      context.signal,
    );
  },
  async 'collab.member-revoke'(client, context, params, key) {
    return client.request(
      key,
      'DELETE',
      `${pagePath(params)}/members/${encodeURIComponent(requiredString(params, 'userId'))}`,
      undefined,
      context.signal,
    );
  },
  async 'collab.invite'(client, context, params, key) {
    return client.request(
      key,
      'POST',
      `${pagePath(params)}/invitations`,
      { email: requiredString(params, 'email'), role: requiredString(params, 'role') },
      context.signal,
    );
  },
  async 'collab.page-invitations'(client, context, params, key) {
    return client.request(key, 'GET', `${pagePath(params)}/invitations`, undefined, context.signal);
  },
  async 'collab.invitation-revoke'(client, context, params, key) {
    return client.request(
      key,
      'DELETE',
      `${pagePath(params)}/invitations/${encodeURIComponent(requiredString(params, 'invitationId'))}`,
      undefined,
      context.signal,
    );
  },
  async 'collab.comments'(client, context, params, key) {
    return client.request(key, 'GET', `${pagePath(params)}/comments`, undefined, context.signal);
  },
  async 'collab.comment'(client, context, params, key) {
    return client.request(
      key,
      'POST',
      `${pagePath(params)}/comments`,
      { nodeId: requiredString(params, 'nodeId'), body: requiredString(params, 'body') },
      context.signal,
    );
  },
  async 'collab.resolve-comment'(client, context, params, key) {
    return client.request(
      key,
      'POST',
      `${pagePath(params)}/comments/${encodeURIComponent(requiredString(params, 'commentId'))}/resolve`,
      undefined,
      context.signal,
    );
  },
  async 'collab.versions'(client, context, params, key) {
    return client.request(key, 'GET', `${pagePath(params)}/versions`, undefined, context.signal);
  },
  async 'collab.publications'(client, context, params, key) {
    return client.request(
      key,
      'GET',
      `${pagePath(params)}/publications`,
      undefined,
      context.signal,
    );
  },
  async 'collab.published'(client, context, params, key) {
    return client.request(key, 'GET', `${pagePath(params)}/published`, undefined, context.signal);
  },
  async 'collab.publish'(client, context, params, key) {
    return client.request(
      key,
      'POST',
      `${pagePath(params)}/publish`,
      { baseVersion: numberParam(params, 'baseVersion') },
      context.signal,
    );
  },
  async 'collab.invitations'(client, context, _params, key) {
    return client.request(key, 'GET', '/v1/invitations', undefined, context.signal);
  },
  async 'collab.accept'(client, context, params, key) {
    return client.request(
      key,
      'POST',
      `/v1/invitations/${encodeURIComponent(requiredString(params, 'invitationId'))}/accept`,
      undefined,
      context.signal,
    );
  },
  async 'collab.table.list'(client, context, params, key) {
    return client.request(key, 'GET', `${pagePath(params)}/tables`, undefined, context.signal);
  },
  async 'collab.table.create'(client, context, params, key) {
    return client.request(
      key,
      'POST',
      `${pagePath(params)}/tables`,
      { name: requiredString(params, 'name'), schema: params.schema },
      context.signal,
    );
  },
  async 'collab.table.schema'(client, context, params, key) {
    return client.request(key, 'GET', `${tablePath(params)}/schema`, undefined, context.signal);
  },
  async 'collab.table.query'(client, context, params, key) {
    const query = new URLSearchParams();
    if (params.pageSize !== undefined) {
      query.set('pageSize', String(numberParam(params, 'pageSize')));
    }
    if (params.startCursor !== undefined) {
      query.set('startCursor', requiredString(params, 'startCursor'));
    }
    const suffix = query.size === 0 ? '' : `?${query.toString()}`;
    return client.request(
      key,
      'GET',
      `${tablePath(params)}/records${suffix}`,
      undefined,
      context.signal,
    );
  },
  async 'collab.table.get'(client, context, params, key) {
    return client.request(key, 'GET', recordPath(params), undefined, context.signal);
  },
  async 'collab.table.add'(client, context, params, key) {
    return client.request(
      key,
      'POST',
      `${tablePath(params)}/records`,
      { properties: params.properties },
      context.signal,
    );
  },
  async 'collab.table.update'(client, context, params, key) {
    return client.request(
      key,
      'PATCH',
      recordPath(params),
      { baseVersion: numberParam(params, 'baseVersion'), properties: params.properties },
      context.signal,
    );
  },
  async 'collab.table.delete'(client, context, params, key) {
    return client.request(
      key,
      'DELETE',
      `${recordPath(params)}?baseVersion=${numberParam(params, 'baseVersion')}`,
      undefined,
      context.signal,
    );
  },
};

export const COLLAB_CONTROL_METHODS = Object.freeze(Object.keys(handlers));

export function handleCollabControl(
  client: Client,
  context: PluginControlContext,
  method: string,
  params: Params,
): Promise<unknown> {
  if (context.userId === undefined) {
    throw new ControlError('USER_REQUIRED', '请先选择用户后重试。');
  }
  const handler = handlers[method];
  if (handler === undefined) {
    throw new ControlError('COLLAB_CONTROL_UNKNOWN', '未知的协作操作。');
  }
  return handler(client, context, params, `${context.home}\0${context.userId}`);
}

export function handleArtifactCollabControl(
  context: PluginControlContext,
  method: string,
  params: Params,
): Promise<unknown> {
  return handleCollabControl(collabClient, context, method, params);
}
