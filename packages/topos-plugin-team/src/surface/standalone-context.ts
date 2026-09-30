import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

export interface WorkspaceListing {
  readonly currentWorkspaceId: string;
  readonly workspaces: readonly { readonly id: string; readonly name: string }[];
}

export interface SummonCard {
  readonly kind: 'expert' | 'team';
  readonly id: string;
  readonly lead: string;
  readonly members: readonly string[];
  readonly source: 'package' | 'team-md';
  readonly displayName?: string;
  readonly displayDescription?: string;
  readonly description?: string;
  readonly removable?: true;
  readonly avatar?: string;
  readonly people?: Readonly<
    Record<string, { readonly expert?: string; readonly displayName?: string }>
  >;
}

export interface TeamSurfaceContext {
  readonly listing: WorkspaceListing;
  readonly summons: readonly SummonCard[];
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

function summonsOf(value: unknown): readonly SummonCard[] {
  const items = recordOf(value)?.items;
  if (!Array.isArray(items)) {
    return [];
  }
  return items.filter((item): item is SummonCard => {
    const row = recordOf(item);
    return (
      row !== null &&
      (row.kind === 'expert' || row.kind === 'team') &&
      typeof row.id === 'string' &&
      typeof row.lead === 'string' &&
      Array.isArray(row.members) &&
      (row.source === 'package' || row.source === 'team-md')
    );
  });
}

export function descriptionOf(item: SummonCard): string | undefined {
  return item.displayDescription ?? item.description;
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
