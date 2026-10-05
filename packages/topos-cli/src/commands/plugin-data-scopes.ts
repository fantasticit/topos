import type { ProcessContext, RunContext, SessionContext, WorkspaceContext } from '@topos/core';
import {
  createPluginDataScopeRuntime,
  type PluginContributionRegistry,
  type PluginRunScope,
  type PluginSessionScope,
  type PluginUserScope,
  type PluginWorkspaceScope,
} from '@topos/plugin-runtime';

interface CliScopes {
  readonly user: Promise<PluginUserScope>;
  readonly workspaces: WeakMap<WorkspaceContext, Promise<PluginWorkspaceScope>>;
  readonly sessions: WeakMap<SessionContext, Promise<PluginSessionScope>>;
  readonly openedWorkspaces: Set<Promise<PluginWorkspaceScope>>;
  readonly openedSessions: Set<Promise<PluginSessionScope>>;
}

const states = new WeakMap<ProcessContext, CliScopes>();
const NO_PLATFORM_CAPABILITIES = Object.freeze({});

function stateFor(
  runtime: ProcessContext,
  registry: PluginContributionRegistry,
  userId: string,
): CliScopes {
  const found = states.get(runtime);
  if (found !== undefined) {
    return found;
  }
  const dataRuntime = createPluginDataScopeRuntime(registry);
  const made: CliScopes = {
    user: dataRuntime.openUser({ id: userId, platform: NO_PLATFORM_CAPABILITIES }),
    workspaces: new WeakMap(),
    sessions: new WeakMap(),
    openedWorkspaces: new Set(),
    openedSessions: new Set(),
  };
  states.set(runtime, made);
  return made;
}

async function sessionScope(
  session: SessionContext,
  registry: PluginContributionRegistry,
): Promise<PluginSessionScope> {
  const workspace = session.workspace;
  const state = stateFor(workspace.process, registry, workspace.scope.userId);
  let workspaceOpened = state.workspaces.get(workspace);
  if (workspaceOpened === undefined) {
    workspaceOpened = state.user.then((user) =>
      user.openWorkspace({
        id: workspace.workspaceId,
        platform: NO_PLATFORM_CAPABILITIES,
      }),
    );
    state.workspaces.set(workspace, workspaceOpened);
    state.openedWorkspaces.add(workspaceOpened);
  }
  let sessionOpened = state.sessions.get(session);
  if (sessionOpened === undefined) {
    sessionOpened = workspaceOpened.then((opened) =>
      opened.openSession({ id: session.sessionId, platform: NO_PLATFORM_CAPABILITIES }),
    );
    state.sessions.set(session, sessionOpened);
    state.openedSessions.add(sessionOpened);
  }
  return await sessionOpened;
}

export async function openCliPluginRunScope(
  session: SessionContext,
  runId: string,
  registry: PluginContributionRegistry | undefined,
  run?: RunContext,
  enabledPluginIds?: ReadonlySet<string>,
  contributions?: PluginContributionRegistry,
): Promise<PluginRunScope | undefined> {
  if (registry === undefined) {
    return undefined;
  }
  return await (
    await sessionScope(session, registry)
  ).openRun({
    id: runId,
    platform:
      run === undefined
        ? NO_PLATFORM_CAPABILITIES
        : { 'run.context': Object.freeze({ current: () => run }) },
    ...(enabledPluginIds === undefined ? {} : { enabledPluginIds }),
    ...(contributions === undefined ? {} : { contributions }),
  });
}

export async function closeCliPluginSessionScope(session: SessionContext): Promise<void> {
  const state = states.get(session.workspace.process);
  const opened = state?.sessions.get(session);
  state?.sessions.delete(session);
  if (opened !== undefined) {
    state?.openedSessions.delete(opened);
  }
  await opened?.then((scope) => scope.close());
}

export async function closeCliPluginWorkspaceScope(workspace: WorkspaceContext): Promise<void> {
  const state = states.get(workspace.process);
  const opened = state?.workspaces.get(workspace);
  state?.workspaces.delete(workspace);
  if (opened !== undefined) {
    state?.openedWorkspaces.delete(opened);
  }
  await opened?.then((scope) => scope.close());
}

export async function closeCliPluginDataScopes(runtime: ProcessContext): Promise<void> {
  const state = states.get(runtime);
  if (state === undefined) {
    return;
  }
  states.delete(runtime);
  await Promise.all([...state.openedSessions].map(async (opened) => (await opened).close()));
  await Promise.all([...state.openedWorkspaces].map(async (opened) => (await opened).close()));
  await (await state.user).close();
}
