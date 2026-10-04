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

interface HostScopes {
  readonly user: Promise<PluginUserScope>;
  readonly workspaces: Map<string, Promise<PluginWorkspaceScope>>;
  readonly sessions: Map<string, Promise<PluginSessionScope>>;
}

const scopes = new WeakMap<ToposHost, HostScopes>();
const NO_PLATFORM_CAPABILITIES = Object.freeze({});

function sessionKey(workspaceId: string, sessionId: string): string {
  return `${workspaceId}\0${sessionId}`;
}

function scopesFor(host: ToposHost): HostScopes | undefined {
  const found = scopes.get(host);
  if (found !== undefined) {
    return found;
  }
  if (host.pluginContributions === undefined) {
    return undefined;
  }
  const runtime = createPluginDataScopeRuntime(host.pluginContributions);
  const made: HostScopes = {
    user: runtime.openUser({
      id: host.userId,
      platform: { 'external-agent.runtime': externalRuntimePlatformPort(host) },
    }),
    workspaces: new Map(),
    sessions: new Map(),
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
): Promise<PluginRunScope | undefined> {
  if (host.pluginContributions === undefined) {
    return undefined;
  }
  const session = await sessionScope(host, workspaceId, sessionId);
  return await session.openRun({
    id: runId,
    ...(enabledPluginIds === undefined ? {} : { enabledPluginIds }),
    platform:
      run === undefined
        ? NO_PLATFORM_CAPABILITIES
        : { 'run.context': Object.freeze({ current: () => run }) },
  });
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

export async function closeHostPluginDataScopes(host: ToposHost): Promise<void> {
  const state = scopes.get(host);
  if (state === undefined) {
    return;
  }
  scopes.delete(host);
  await Promise.all([...state.sessions.values()].map(async (opened) => (await opened).close()));
  await Promise.all([...state.workspaces.values()].map(async (opened) => (await opened).close()));
  await (await state.user).close();
}
