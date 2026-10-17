import { ControlError, requiredString } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

import type { createCollabClient } from './collab-client.js';

type Client = ReturnType<typeof createCollabClient>;
type Params = Record<string, unknown>;
type Handler = (
  client: Client,
  context: PluginControlContext,
  params: Params,
  key: string,
) => Promise<unknown>;

function pathOf(params: Params): string {
  return `/v1/files/${encodeURIComponent(requiredString(params, 'id'))}`;
}

function parentOf(params: Params): string | null {
  return params.parentId === null || params.parentId === undefined
    ? null
    : requiredString(params, 'parentId');
}

function numberOf(params: Params, name: string): number {
  const value = params[name];
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new ControlError('INVALID_PARAMS', `${name} 必须是正整数。`);
  }
  return value;
}

export const FILE_CONTROL_HANDLERS: Readonly<Record<string, Handler>> = {
  async 'collab.files.list'(client, context, params, key) {
    const query = new URLSearchParams();
    if (params.parentId !== undefined && params.parentId !== null) {
      query.set('parentId', requiredString(params, 'parentId'));
    }
    if (params.query !== undefined && params.query !== '') {
      query.set('query', requiredString(params, 'query'));
    }
    if (params.kind !== undefined && params.kind !== '') {
      query.set('kind', requiredString(params, 'kind'));
    }
    if (params.sort !== undefined) {
      query.set('sort', requiredString(params, 'sort'));
    }
    if (params.descending === false) {
      query.set('descending', 'false');
    }
    if (params.favoriteOnly === true) {
      query.set('favorite', 'true');
    }
    if (params.page !== undefined) {
      query.set('page', String(numberOf(params, 'page')));
    }
    if (params.pageSize !== undefined) {
      query.set('pageSize', String(numberOf(params, 'pageSize')));
    }
    return client.request(
      key,
      'GET',
      `/v1/files${query.size === 0 ? '' : `?${query.toString()}`}`,
      undefined,
      context.signal,
    );
  },
  async 'collab.files.read'(client, context, params, key) {
    return client.request(key, 'GET', pathOf(params), undefined, context.signal);
  },
  async 'collab.files.folder'(client, context, params, key) {
    return client.request(
      key,
      'POST',
      '/v1/files',
      { kind: 'folder', parentId: parentOf(params), name: requiredString(params, 'name') },
      context.signal,
    );
  },
  async 'collab.files.upload'(client, context, params, key) {
    if (typeof params.data !== 'string') {
      throw new ControlError('INVALID_PARAMS', '文件内容无效。');
    }
    return client.request(
      key,
      'POST',
      '/v1/files',
      {
        kind: 'file',
        parentId: parentOf(params),
        name: requiredString(params, 'name'),
        mediaType: requiredString(params, 'mediaType'),
        data: params.data,
        onConflict: requiredString(params, 'onConflict'),
      },
      context.signal,
    );
  },
  async 'collab.files.update'(client, context, params, key) {
    const change: Record<string, unknown> = {};
    if (params.name !== undefined) {
      change.name = requiredString(params, 'name');
    }
    if (params.parentId !== undefined) {
      change.parentId = parentOf(params);
    }
    if (params.favorite !== undefined) {
      if (typeof params.favorite !== 'boolean') {
        throw new ControlError('INVALID_PARAMS', '收藏状态无效。');
      }
      change.favorite = params.favorite;
    }
    return client.request(key, 'PATCH', pathOf(params), change, context.signal);
  },
  async 'collab.files.delete'(client, context, params, key) {
    return client.request(key, 'DELETE', pathOf(params), undefined, context.signal);
  },
  async 'collab.files.versions'(client, context, params, key) {
    return client.request(key, 'GET', `${pathOf(params)}/versions`, undefined, context.signal);
  },
  async 'collab.files.content'(client, context, params, key) {
    const suffix = params.version === undefined ? '' : `?version=${numberOf(params, 'version')}`;
    return client.request(
      key,
      'GET',
      `${pathOf(params)}/content${suffix}`,
      undefined,
      context.signal,
    );
  },
  async 'collab.files.restore'(client, context, params, key) {
    return client.request(
      key,
      'POST',
      `${pathOf(params)}/restore`,
      { version: numberOf(params, 'version') },
      context.signal,
    );
  },
};
