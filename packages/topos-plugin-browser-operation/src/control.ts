import { createBrowserSettings } from './settings.js';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { ControlError } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import { openBrowserBackend } from './backend.js';
import { BrowserSession, type BrowserAction, type BrowserBackend } from './session.js';

export const BROWSER_METHODS = [
  'browser-operation.settings.read',
  'browser-operation.settings.save',
  'browser-operation.open',
  'browser-operation.grant',
  'browser-operation.execute',
  'browser-operation.cancel',
  'browser-operation.read',
] as const;
type OpenBackend = typeof openBrowserBackend;
interface Entry {
  readonly session: BrowserSession;
  readonly taskId: string;
  readonly workspaceId: string;
}
export function createBrowserControl(open: OpenBackend = openBrowserBackend) {
  const entries = new Map<string, Entry>();
  const opening = new Set<string>();
  const userKey = (context: PluginControlContext) => `${context.home}\0${context.userId}`;
  const closeUser = (userId: string) => {
    for (const [key, entry] of entries) {
      if (key.endsWith(`\0${userId}`)) {
        entry.session.cancel();
        entries.delete(key);
      }
    }
  };
  const handle = async (
    context: PluginControlContext,
    method: string,
    params: Record<string, unknown>,
  ) => {
    if (!context.userId || !context.runtime) {
      throw new ControlError(
        'BROWSER_RUNTIME_UNAVAILABLE',
        '浏览器操作当前不可用。请重新打开应用后重试。',
      );
    }
    const key = userKey(context);
    if (method === 'browser-operation.read') {
      const entry = entries.get(key);
      if (
        entry?.workspaceId !== context.workspaceId ||
        (params.taskId !== undefined && params.taskId !== entry?.taskId)
      ) {
        return { ready: false, state: 'not-connected' };
      }
      return entry?.session.status() ?? { ready: false, state: 'not-connected' };
    }
    if (context.peerCaller !== undefined) {
      throw new ControlError(
        'BROWSER_LOCAL_APPROVAL_REQUIRED',
        '此操作需要在本机确认。请在应用内选择目标并批准。',
      );
    }
    if (method.startsWith('browser-operation.settings.')) {
      const dir = context.runtime.layout.user(context.userId).dataDir('browser-operation');
      const settings = createBrowserSettings(context.runtime.storage.createDocStore(dir));
      return method === 'browser-operation.settings.read'
        ? settings.read()
        : settings.save(params, context.signal);
    }
    if (method === 'browser-operation.open') {
      return start(context, params, key, entries, opening, open);
    }
    const entry = entries.get(key);
    if (entry === undefined) {
      throw new Error('BROWSER_NOT_CONNECTED');
    }
    if (
      context.workspaceId !== entry.workspaceId ||
      (params.taskId !== undefined && params.taskId !== entry.taskId)
    ) {
      throw new Error('BROWSER_SCOPE_MISMATCH');
    }
    if (method === 'browser-operation.cancel') {
      entry.session.cancel();
      entries.delete(key);
      return { state: 'cancelled' };
    }
    const taskId = stringOf(params.taskId);
    await requireTask(context, taskId);
    if (method === 'browser-operation.grant') {
      entry.session.grant(
        taskId,
        stringsOf(params.origins),
        stringsOf(params.actions),
        Number(params.expiresAt),
      );
      return { authorized: true };
    }
    if (method !== 'browser-operation.execute') {
      throw new Error('BROWSER_METHOD_INVALID');
    }
    const abort = () => entry.session.cancel();
    context.signal?.throwIfAborted();
    context.signal?.addEventListener('abort', abort, { once: true });
    try {
      return await entry.session.execute(taskId, actionOf(params.action));
    } finally {
      context.signal?.removeEventListener('abort', abort);
    }
  };
  return {
    control: controlContribution(BROWSER_METHODS, handle, { dataScope: 'user' }),
    closeUser,
  };
}
async function start(
  context: PluginControlContext,
  params: Record<string, unknown>,
  key: string,
  entries: Map<string, Entry>,
  opening: Set<string>,
  open: OpenBackend,
) {
  if (opening.has(key)) {
    throw new Error('BROWSER_OPEN_ACTIVE');
  }
  const workspaceId = context.workspaceId;
  if (!workspaceId) {
    throw new Error('BROWSER_WORKSPACE_REQUIRED');
  }
  opening.add(key);
  entries.get(key)?.session.cancel();
  entries.delete(key);
  let backend: BrowserBackend | undefined;
  try {
    const taskId = stringOf(params.taskId);
    await requireTask(context, taskId);
    const dir = context.runtime!.layout.user(context.userId!).dataDir('browser-operation');
    const profile = path.join(dir, createHash('sha256').update(workspaceId).digest('hex'));
    const holder: { session?: BrowserSession } = {};
    backend = await open(stringOf(params.executable), profile, (url) =>
      holder.session?.observe(url),
    );
    context.signal?.throwIfAborted();
    const session = new BrowserSession(backend, workspaceId, taskId);
    holder.session = session;
    context.userScope?.assertActive();
    entries.set(key, { session, taskId, workspaceId });
    return session.status();
  } catch (error) {
    backend?.close();
    throw error;
  } finally {
    opening.delete(key);
  }
}
function stringOf(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 4096) {
    throw new Error('BROWSER_INPUT_INVALID');
  }
  return value;
}
function stringsOf(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((one) => typeof one === 'string')) {
    throw new Error('BROWSER_INPUT_INVALID');
  }
  return value;
}
function actionOf(value: unknown): BrowserAction {
  if (typeof value !== 'object' || value === null) {
    throw new Error('BROWSER_INPUT_INVALID');
  }
  const action = value as Record<string, unknown>;
  if (action.kind === 'inspect') {
    return { kind: 'inspect' };
  }
  if (action.kind === 'navigate') {
    return { kind: 'navigate', url: stringOf(action.url) };
  }
  if (action.kind === 'click') {
    return { kind: 'click', selector: stringOf(action.selector) };
  }
  if (action.kind === 'type') {
    return { kind: 'type', selector: stringOf(action.selector), text: stringOf(action.text) };
  }
  throw new Error('BROWSER_INPUT_INVALID');
}

async function requireTask(context: PluginControlContext, taskId: string): Promise<void> {
  if (context.sessions === undefined || context.workspaceId === undefined) {
    throw new Error('BROWSER_SESSION_ACCESS_UNAVAILABLE');
  }
  const exists =
    context.sessions.exists === undefined
      ? (await context.sessions.list(context.workspaceId)).some(
          (session) => session.sessionId === taskId,
        )
      : await context.sessions.exists(context.workspaceId, taskId);
  if (!exists) {
    throw new Error('BROWSER_SCOPE_MISMATCH');
  }
  context.userScope?.assertActive();
}
