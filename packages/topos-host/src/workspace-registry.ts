import {
  listWorkspaceIds,
  mutateSystemConfig,
  readSystemConfig,
  registerWorkspaceEntry,
  visibleWorkspaceEntries,
  workspaceEntryOf,
  type WorkspaceContext,
} from '@topos/core';

import type { ToposHost } from './host.js';
import { byRecency } from './session-order.js';
import type { HostSession } from './types.js';

export interface ListedWorkspace {
  readonly id: string;
  readonly name: string;
}

export async function listVisibleWorkspaces(host: ToposHost): Promise<readonly ListedWorkspace[]> {
  const config = await readSystemConfig(host.process.docs);
  const visible = new Map(visibleWorkspaceEntries(config).map((entry) => [entry.id, entry]));
  const hidden = new Set(
    config.workspaces.filter((entry) => entry.hidden === true).map((entry) => entry.id),
  );
  const rows: ListedWorkspace[] = [];
  for (const id of await listWorkspaceIds(host.process, host.userId)) {
    if (hidden.has(id)) {
      continue;
    }
    const workspace = await host.workspaceOf(id);
    rows.push({ id, name: visible.get(id)?.name ?? workspace.manifest.name });
  }
  return rows;
}

export async function listVisibleSessions(host: ToposHost): Promise<readonly HostSession[]> {
  const grouped = await Promise.all(
    (await listVisibleWorkspaces(host)).map(({ id }) => host.listSessions(id)),
  );
  return byRecency(grouped.flat());
}

export async function rememberVisibleWorkspace(
  host: ToposHost,
  workspace: WorkspaceContext,
  name: string,
): Promise<ListedWorkspace> {
  await mutateSystemConfig(host.process.docs, (config) => ({
    config: registerWorkspaceEntry(config, {
      id: workspace.workspaceId,
      name,
      root: workspace.scope.root,
      owner: workspace.userId,
    }),
    result: undefined,
  }));
  return { id: workspace.workspaceId, name };
}

export async function renameWorkspaceListing(
  host: ToposHost,
  workspaceId: string,
  name: string,
): Promise<ListedWorkspace> {
  const workspace = await host.workspaceOf(workspaceId);
  await mutateSystemConfig(host.process.docs, (config) => {
    const current = workspaceEntryOf(config, workspaceId);
    return {
      config: registerWorkspaceEntry(config, {
        ...(current ?? { id: workspaceId, root: workspace.scope.root, owner: workspace.userId }),
        name,
      }),
      result: undefined,
    };
  });
  return { id: workspaceId, name };
}

export async function hideWorkspaceListing(
  host: ToposHost,
  workspaceId: string,
): Promise<{ workspaceId: string }> {
  const workspace = await host.workspaceOf(workspaceId);
  await mutateSystemConfig(host.process.docs, (config) => {
    const current = workspaceEntryOf(config, workspaceId);
    return {
      config: registerWorkspaceEntry(config, {
        ...(current ?? {
          id: workspaceId,
          name: workspace.manifest.name,
          root: workspace.scope.root,
          owner: workspace.userId,
        }),
        hidden: true,
      }),
      result: undefined,
    };
  });
  return { workspaceId };
}
