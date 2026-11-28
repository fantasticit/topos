import { connectionStatusOf, type PluginConnectionStatus } from '@topos/plugin-contract';
import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';
import { invokePluginConnection } from './plugin-connection-dispatch.js';
import { createPluginOAuthCallback } from './plugin-oauth-callback.js';

const flows = new WeakMap<
  ToposHost,
  Map<string, Awaited<ReturnType<typeof createPluginOAuthCallback>>>
>();
const controllers = new WeakMap<ToposHost, Map<string, AbortController>>();
const failures = new WeakMap<ToposHost, Map<string, PluginConnectionStatus>>();
function controls(host: ToposHost) {
  let value = controllers.get(host);
  if (!value) {
    value = new Map();
    controllers.set(host, value);
  }
  return value;
}
function errors(host: ToposHost) {
  let value = failures.get(host);
  if (!value) {
    value = new Map();
    failures.set(host, value);
  }
  return value;
}
export function closeHostPluginConnections(host: ToposHost): void {
  for (const value of controls(host).values()) {
    value.abort();
  }
  for (const value of sessions(host).values()) {
    value.close();
  }
  controls(host).clear();
  sessions(host).clear();
  errors(host).clear();
}
export function cancelPluginConnection(host: ToposHost, pluginId: string, attemptId?: unknown) {
  const flow = sessions(host).get(pluginId);
  if (typeof attemptId === 'string' && flow?.state !== attemptId) {
    return;
  }
  controls(host).get(pluginId)?.abort();
  controls(host).delete(pluginId);
  sessions(host).delete(pluginId);
  flow?.close();
  errors(host).delete(pluginId);
}
function sessions(host: ToposHost) {
  let value = flows.get(host);
  if (value === undefined) {
    value = new Map();
    flows.set(host, value);
  }
  return value;
}
function declaration(host: ToposHost, pluginId: string) {
  const entry = pluginCatalogOf(host).find((row) => row.manifest.id === pluginId);
  if (!entry) {
    throw new Error('插件已不可用，请刷新列表。');
  }
  return entry;
}
export async function pluginConnectionStatus(
  host: ToposHost,
  pluginId: string,
): Promise<PluginConnectionStatus | null> {
  const entry = declaration(host, pluginId);
  if (!entry.manifest.connection || entry.manifest.connection.kind === 'none') {
    return null;
  }
  if (!['active', 'degraded'].includes(entry.state)) {
    return { state: 'unavailable', reason: '插件尚未启用或未能加载。请先启用插件，再重新连接。' };
  }
  const failure = errors(host).get(pluginId);
  if (failure) {
    return failure;
  }
  try {
    return connectionStatusOf(await invokePluginConnection(host, pluginId, 'status'));
  } catch {
    return {
      state: 'unavailable',
      reason: '连接状态暂时无法读取。请检查插件与依赖是否启用，然后重试。',
    };
  }
}
function fieldsOf(
  fields: unknown,
  declared: readonly { readonly key: string; readonly required?: boolean }[],
) {
  if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) {
    throw new Error('请填写有效的连接配置。');
  }
  const raw = fields as Record<string, unknown>;
  const result: Record<string, string> = Object.create(null);
  for (const field of declared) {
    const value = raw[field.key];
    if (
      (field.required && (typeof value !== 'string' || !value.trim())) ||
      (value !== undefined && (typeof value !== 'string' || value.length > 8192))
    ) {
      throw new Error('连接字段缺失或超过长度限制，请检查配置。');
    }
    if (typeof value === 'string') {
      result[field.key] = value;
    }
  }
  return result;
}
export async function connectPlugin(host: ToposHost, pluginId: string, fields: unknown) {
  const entry = declaration(host, pluginId);
  const config = entry.manifest.connection;
  if (!config || config.kind === 'none') {
    throw new Error('此插件无需连接。');
  }
  const params = fieldsOf(fields ?? {}, config.fields ?? []);
  cancelPluginConnection(host, pluginId);
  const controller = new AbortController();
  controls(host).set(pluginId, controller);
  if (config.kind !== 'oauth') {
    try {
      const result = await invokePluginConnection(
        host,
        pluginId,
        'connect',
        params,
        controller.signal,
      );
      return { status: connectionStatusOf(result) };
    } finally {
      if (controls(host).get(pluginId) === controller) {
        controls(host).delete(pluginId);
      }
    }
  }
  return startOAuth(host, pluginId, params, controller);
}
async function startOAuth(
  host: ToposHost,
  pluginId: string,
  fields: Record<string, string>,
  controller: AbortController,
) {
  if (sessions(host).size >= 16) {
    controls(host).delete(pluginId);
    throw new Error('授权窗口过多，请关闭已有授权窗口后重试。');
  }
  const flow = await createPluginOAuthCallback(async (code) => {
    await invokePluginConnection(
      host,
      pluginId,
      'connect',
      { code, state: flow.state, redirectUri: flow.redirectUri },
      flow.signal,
    );
  });
  if (controller.signal.aborted) {
    flow.close();
    throw new Error('授权已取消，请重新连接。');
  }
  sessions(host).set(pluginId, flow);
  const close = () => flow.close();
  controller.signal.addEventListener('abort', close, { once: true });
  try {
    const result = (await invokePluginConnection(
      host,
      pluginId,
      'connect',
      { ...fields, state: flow.state, redirectUri: flow.redirectUri },
      controller.signal,
    )) as { authorizationUrl?: unknown; state?: unknown } | null;
    if (typeof result?.authorizationUrl !== 'string') {
      flow.close();
      if (sessions(host).get(pluginId) === flow) {
        sessions(host).delete(pluginId);
        controls(host).delete(pluginId);
      }
      controller.signal.removeEventListener('abort', close);
      return {
        status: result?.state
          ? connectionStatusOf(result)
          : await pluginConnectionStatus(host, pluginId),
      };
    }
    const url = new URL(result.authorizationUrl);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.searchParams.getAll('state').length !== 1 ||
      url.searchParams.getAll('redirect_uri').length !== 1 ||
      url.searchParams.get('state') !== flow.state ||
      url.searchParams.get('redirect_uri') !== flow.redirectUri
    ) {
      throw new Error('授权地址未通过校验，请更新插件后重新连接。');
    }
    void flow.completion
      .catch(() => {
        if (sessions(host).get(pluginId) === flow && !controller.signal.aborted) {
          errors(host).set(pluginId, {
            state: 'error',
            reason: '授权未完成或已过期，请重新连接。',
          });
        }
      })
      .finally(() => {
        if (sessions(host).get(pluginId) === flow) {
          sessions(host).delete(pluginId);
          controls(host).delete(pluginId);
        }
        controller.signal.removeEventListener('abort', close);
      })
      .catch(() => undefined);
    return {
      authorizationUrl: url.href,
      attemptId: flow.state,
      status: { state: 'disconnected' as const },
    };
  } catch (error) {
    flow.close();
    if (sessions(host).get(pluginId) === flow) {
      sessions(host).delete(pluginId);
      controls(host).delete(pluginId);
    }
    controller.signal.removeEventListener('abort', close);
    throw error;
  }
}
export async function disconnectPlugin(host: ToposHost, pluginId: string) {
  cancelPluginConnection(host, pluginId);
  const entry = declaration(host, pluginId);
  if (!entry.manifest.connection || entry.manifest.connection.kind === 'none') {
    return null;
  }
  await invokePluginConnection(host, pluginId, 'disconnect');
  return pluginConnectionStatus(host, pluginId);
}
