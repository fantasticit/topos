import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import {
  asSummonCatalog,
  type SummonCatalog,
} from '@topos/ui/features/launchpad/model/summon-catalog.js';

export interface WorkspaceListing {
  readonly currentWorkspaceId: string;
  readonly workspaces: readonly { readonly id: string; readonly name: string }[];
}

export interface TeamSurfaceContext {
  readonly listing: WorkspaceListing;
  readonly summons: SummonCatalog;
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;
}

function workspaceListingOf(value: unknown): WorkspaceListing | null {
  const row = recordOf(value);
  if (
    row === null ||
    typeof row.currentWorkspaceId !== 'string' ||
    !Array.isArray(row.workspaces)
  ) {
    return null;
  }
  const workspaces = row.workspaces.filter(
    (item): item is { id: string; name: string } =>
      recordOf(item) !== null &&
      typeof recordOf(item)?.id === 'string' &&
      typeof recordOf(item)?.name === 'string',
  );
  return workspaces.length === row.workspaces.length
    ? { currentWorkspaceId: row.currentWorkspaceId, workspaces }
    : null;
}

function summonsOf(value: unknown): SummonCatalog {
  const items = recordOf(value)?.items;
  if (!Array.isArray(items)) {
    return asSummonCatalog({ experts: [], groups: [] });
  }
  return asSummonCatalog({
    experts: items.filter((item) => recordOf(item)?.kind === 'expert'),
    groups: items.filter((item) => recordOf(item)?.kind === 'group'),
  });
}

export async function loadTeamSurfaceContext(
  client: PluginSurfaceClient,
): Promise<TeamSurfaceContext> {
  const [workspace, summons] = await Promise.all([
    client.call('workspace.list'),
    client.call('catalog.read', { kind: 'summons' }),
  ]);
  const listing = workspaceListingOf(workspace);
  if (listing === null) {
    throw new Error('当前工作区信息不可用。');
  }
  return { listing, summons: summonsOf(summons) };
}
