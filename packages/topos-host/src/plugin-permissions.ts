import type { PluginRuntimeServices } from '@topos/core';
import type { PermissionRequest } from '@topos/core/protocol';
import type { ToposHost } from './host.js';

type Handler = Parameters<NonNullable<PluginRuntimeServices['onPermissionApproval']>>[0];
const handlers = new WeakMap<ToposHost, Map<string, Set<Handler>>>();

/** 注册只覆盖本轮所在会话；调用方将释放函数挂到运行作用域。 */
export function registerPluginPermission(host: ToposHost, sessionId: string, handler: Handler) {
  let sessions = handlers.get(host);
  if (!sessions) {
    sessions = new Map();
    handlers.set(host, sessions);
  }
  let current = sessions.get(sessionId);
  if (!current) {
    current = new Set();
    sessions.set(sessionId, current);
  }
  current.add(handler);
  const registered = current;
  return () => {
    registered.delete(handler);
    if (registered.size === 0) {
      sessions.delete(sessionId);
    }
  };
}

export async function persistPluginPermission(
  host: ToposHost,
  sessionId: string,
  request: PermissionRequest,
): Promise<boolean> {
  for (const handler of handlers.get(host)?.get(sessionId) ?? []) {
    if (await handler({ request, scope: 'workspace' })) {
      return true;
    }
  }
  return false;
}
