import { openSessionContext, type SessionContext, type WorkspaceContext } from '@topos/core';
import type { ToposHost } from './host.js';
import { releaseHostPluginScopes, interruptHostPluginScope } from './plugin-scopes.js';

const SESSIONS = new WeakMap<ToposHost, Map<string, SessionContext>>();

export function interruptHostSession(host: ToposHost, sessionId: string, reason: string): void {
  const context = SESSIONS.get(host)?.get(sessionId);
  if (context) {
    interruptHostPluginScope(host, context, reason);
  }
}

/** 会话作用域跨运行保留；归档与宿主关闭才是它的生命周期终点。 */
export function hostSessionContext(
  host: ToposHost,
  workspace: WorkspaceContext,
  sessionId: string,
): SessionContext {
  let sessions = SESSIONS.get(host);
  if (!sessions) {
    sessions = new Map();
    SESSIONS.set(host, sessions);
  }
  const found = sessions.get(sessionId);
  if (found) {
    if (found.workspace !== workspace) {
      throw new Error('会话不能跨工作区复用。');
    }
    return found;
  }
  const context = openSessionContext(workspace, { sessionId });
  sessions.set(sessionId, context);
  return context;
}

export async function releaseHostSession(host: ToposHost, sessionId: string): Promise<void> {
  const sessions = SESSIONS.get(host);
  const context = sessions?.get(sessionId);
  if (!context) {
    return;
  }
  sessions?.delete(sessionId);
  try {
    await releaseHostPluginScopes(host, [context]);
  } finally {
    context.dispose();
  }
}

export function disposeHostSessionContexts(host: ToposHost): void {
  const sessions = SESSIONS.get(host);
  SESSIONS.delete(host);
  for (const context of sessions?.values() ?? []) {
    context.dispose();
  }
}
