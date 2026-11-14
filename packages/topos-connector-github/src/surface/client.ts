import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { ItemKind, RepositoryItem, RepositoryPage } from '../reader.js';

export interface Repository {
  readonly root: string | null;
  readonly repos: readonly string[];
  readonly selected?: string;
}

export interface Agent {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
}

export interface ViewQuery {
  readonly repo: string;
  readonly project: string | null;
  readonly kind: ItemKind;
  readonly page: number;
}

export class AccessFailure extends Error {}

export async function createRepositoryClient(client: PluginSurfaceClient) {
  const [{ workspace }, { sessionId }] = await Promise.all([
    client.call('workspace.current') as Promise<{ workspace: { id: string } }>,
    client.call('conversation.current') as Promise<{ sessionId: string }>,
  ]);
  const scope = { workspaceId: workspace.id, sessionId };
  const control = <T>(method: string, params: Record<string, unknown> = {}) =>
    client.callControl(method, { ...scope, ...params }) as Promise<T>;
  const navigate = async (target: string) => {
    const { targets } = (await client.call('navigation.targets')) as {
      targets?: Record<string, string>;
    };
    const handle = targets?.[target];
    if (handle === undefined) {
      throw new Error('请从「插件」页打开对应的设置。');
    }
    await client.call('navigation.open', { handle });
  };
  return {
    repository: (selection?: { project: string; repo?: string }) =>
      control<Repository>('github.repository', selection && { ...selection, remember: true }),
    async pick() {
      const { path } = (await client.call('folder.pick')) as { path: string | null };
      return path;
    },
    async list(query: ViewQuery) {
      const value = await control<RepositoryPage | { accessError: string }>('github.items', {
        ...query,
      });
      if ('accessError' in value) {
        throw new AccessFailure(value.accessError);
      }
      return value;
    },
    detail: (query: ViewQuery, number: number) =>
      control<RepositoryItem>('github.items', { ...query, number }),
    agents: async () => (await control<{ items: readonly Agent[] }>('github.agents')).items,
    repair: (query: ViewQuery, item: RepositoryItem, agent: string) =>
      control<{ sessionId: string }>('github.repair', {
        ...query,
        number: item.number,
        head: item.head,
        agent,
      }),
    settings: navigate,
    openExternal: (url: string) => client.call('external.open', { url }),
    openConversation: (id: string) =>
      client.call('conversation.open', { workspaceId: scope.workspaceId, sessionId: id }),
  };
}

export type RepositoryClient = Awaited<ReturnType<typeof createRepositoryClient>>;
