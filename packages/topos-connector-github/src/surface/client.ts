import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { ItemKind, RepositoryItem, RepositoryPage } from '../reader.js';

export interface Repository {
  readonly root: string | null;
  readonly repos: readonly string[];
  readonly selected?: string;
}

export interface ViewQuery {
  readonly repo: string;
  readonly project: string | null;
  readonly kind: ItemKind;
  readonly page: number;
}

export class AccessFailure extends Error {}

export async function createRepositoryClient(client: PluginSurfaceClient) {
  const { workspace } = (await client.call('workspace.current')) as {
    workspace: { id: string };
  };
  const scope = { workspaceId: workspace.id };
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
    settings: navigate,
    openExternal: (url: string) => client.call('external.open', { url }),
  };
}

export type RepositoryClient = Awaited<ReturnType<typeof createRepositoryClient>>;
