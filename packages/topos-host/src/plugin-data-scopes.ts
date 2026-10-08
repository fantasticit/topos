import {
  createPluginDataScopeRuntime,
  type PluginRunScope,
  type PluginSessionScope,
  type PluginUserScope,
  type PluginWorkspaceScope,
} from '@topos/plugin-runtime';
import type { RunContext } from '@topos/core';

import type { ToposHost } from './host.js';
import { externalRuntimePlatformPort } from './external-agent-runtime.js';
import { invokePeerControl } from './plugin-call-rpc.js';
import { createPluginSessionPresenter } from './plugin-session-presenter.js';
import { createPluginSessionControl } from './plugin-session-control.js';

interface HostScopes {
  readonly user: Promise<PluginUserScope>;
  readonly workspaces: Map<string, Promise<PluginWorkspaceScope>>;
  readonly sessions: Map<string, Promise<PluginSessionScope>>;
  readonly runs: Set<Promise<PluginRunScope>>;
}

interface ManagedHostScope {
  quiesce(): Promise<void>;
  close(): Promise<void>;
}

const scopes = new WeakMap<ToposHost, HostScopes>();
const closingScopes = new WeakMap<ToposHost, Promise<void>>();
const NO_PLATFORM_CAPABILITIES = Object.freeze({});

function sessionKey(workspaceId: string, sessionId: string): string {
  return `${workspaceId}\0${sessionId}`;
}

function trackedRunScope(scope: PluginRunScope, release: () => void): PluginRunScope {
  let closing: Promise<void> | undefined;
  return Object.freeze({
    get extensionSlots() {
      return scope.extensionSlots;
    },
    scopeOf: (pluginId: string) => scope.scopeOf(pluginId),
    readyScopeOf: (pluginId: string) => scope.readyScopeOf(pluginId),
    quiesce: () => scope.quiesce(),
    close() {
      closing ??= scope.close().finally(release);
      return closing;
    },
  });
}

function scopesFor(host: ToposHost): HostScopes | undefined {
  if (closingScopes.has(host)) {
    throw new Error('Host 插件数据作用域正在关闭。');
  }
  const found = scopes.get(host);
  if (found !== undefined) {
    return found;
  }
  if (host.pluginContributions === undefined) {
    return undefined;
  }
  const runtime = createPluginDataScopeRuntime(host.pluginContributions, {
    peerInvoker: (target, method, params, signal) =>
      invokePeerControl(host, target, method, params, signal),
    sessionPresenter: (plugin) => createPluginSessionPresenter(host, plugin),
    sessionControl: (plugin) => createPluginSessionControl(host, plugin),
  });
  const made: HostScopes = {
    user: runtime.openUser({
      id: host.userId,
      platform: { 'external-agent.runtime': externalRuntimePlatformPort(host) },
    }),
    workspaces: new Map(),
    sessions: new Map(),
    runs: new Set(),
  };
  scopes.set(host, made);
  return made;
}

export async function openHostPluginUserScope(
  host: ToposHost,
): Promise<PluginUserScope | undefined> {
  return await scopesFor(host)?.user;
}

async function workspaceScope(host: ToposHost, workspaceId: string): Promise<PluginWorkspaceScope> {
  const state = scopesFor(host);
  if (state === undefined) {
    throw new Error('插件贡献注册表未装配。');
  }
  let opened = state.workspaces.get(workspaceId);
  if (opened === undefined) {
    opened = state.user.then((user) =>
      user.openWorkspace({ id: workspaceId, platform: NO_PLATFORM_CAPABILITIES }),
    );
    state.workspaces.set(workspaceId, opened);
  }
  return await opened;
}

export async function openHostPluginWorkspaceScope(
  host: ToposHost,
  workspaceId: string,
): Promise<PluginWorkspaceScope | undefined> {
  if (host.pluginContributions === undefined) {
    return undefined;
  }
  return await workspaceScope(host, workspaceId);
}

async function sessionScope(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<PluginSessionScope> {
  const state = scopesFor(host);
  if (state === undefined) {
    throw new Error('插件贡献注册表未装配。');
  }
  const key = sessionKey(workspaceId, sessionId);
  let opened = state.sessions.get(key);
  if (opened === undefined) {
    opened = workspaceScope(host, workspaceId).then((workspace) =>
      workspace.openSession({ id: sessionId, platform: NO_PLATFORM_CAPABILITIES }),
    );
    state.sessions.set(key, opened);
  }
  return await opened;
}

export async function openHostPluginSessionScope(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<PluginSessionScope | undefined> {
  if (host.pluginContributions === undefined) {
    return undefined;
  }
  return await sessionScope(host, workspaceId, sessionId);
}

export async function openHostPluginRunScope(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
  runId: string,
  run?: RunContext,
  enabledPluginIds?: ReadonlySet<string>,
  contributions?: import('@topos/plugin-runtime').PluginContributionRegistry,
): Promise<PluginRunScope | undefined> {
  if (host.pluginContributions === undefined) {
    return undefined;
  }
  const state = scopesFor(host)!;
  const opened = sessionScope(host, workspaceId, sessionId).then((session) =>
    session.openRun({
      id: runId,
      ...(enabledPluginIds === undefined ? {} : { enabledPluginIds }),
      ...(contributions === undefined ? {} : { contributions }),
      platform:
        run === undefined
          ? NO_PLATFORM_CAPABILITIES
          : { 'run.context': Object.freeze({ current: () => run }) },
    }),
  );
  state.runs.add(opened);
  void opened.catch(() => state.runs.delete(opened));
  const scope = await opened;
  return trackedRunScope(scope, () => state.runs.delete(opened));
}

export async function closeHostPluginSessionScope(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<void> {
  const state = scopes.get(host);
  const key = sessionKey(workspaceId, sessionId);
  const session = state?.sessions.get(key);
  state?.sessions.delete(key);
  await session?.then((opened) => opened.close());
}

export function closeHostPluginDataScopes(host: ToposHost): Promise<void> {
  const existing = closingScopes.get(host);
  if (existing !== undefined) {
    return existing;
  }
  const state = scopes.get(host);
  if (state === undefined) {
    const closed = Promise.resolve();
    closingScopes.set(host, closed);
    return closed;
  }
  scopes.delete(host);
  const closing = closeHostScopes(state);
  closingScopes.set(host, closing);
  return closing;
}

async function closeHostScopes(state: HostScopes): Promise<void> {
  const eagerUserQuiesce = state.user.then((user) => user.quiesce());
  void eagerUserQuiesce.catch(() => undefined);
  const errors: unknown[] = [];
  const [users, workspaces, sessions, runs] = await Promise.all([
    resolveScopes([state.user], errors),
    resolveScopes([...state.workspaces.values()], errors),
    resolveScopes([...state.sessions.values()], errors),
    resolveScopes([...state.runs], errors),
  ]);
  for (const opened of [users, workspaces, sessions, runs]) {
    await settleScopeOperation(opened, 'quiesce', errors);
  }
  for (const opened of [runs, sessions, workspaces, users]) {
    await settleScopeOperation(opened, 'close', errors);
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, 'Host 插件数据作用域释放失败。');
  }
}

async function resolveScopes(
  pending: readonly Promise<ManagedHostScope>[],
  errors: unknown[],
): Promise<ManagedHostScope[]> {
  const settled = await Promise.allSettled(pending);
  errors.push(
    ...settled.flatMap((result) => (result.status === 'rejected' ? [result.reason] : [])),
  );
  return settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
}

async function settleScopeOperation(
  opened: readonly ManagedHostScope[],
  operation: 'quiesce' | 'close',
  errors: unknown[],
): Promise<void> {
  const settled = await Promise.allSettled(opened.map((scope) => scope[operation]()));
  errors.push(
    ...settled.flatMap((result) => (result.status === 'rejected' ? [result.reason] : [])),
  );
}
