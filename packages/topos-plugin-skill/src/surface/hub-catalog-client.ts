import type { HubFailure, HubPage, HubSource } from '../hub-types.js';
import type { LibraryCall } from './library-client.js';
export interface HubGroup extends HubPage {
  readonly source: HubSource;
  readonly error?: HubFailure;
  readonly categories?: readonly { id: string; label: string }[];
  readonly categoryError?: boolean;
  readonly loading?: boolean;
}
export async function loadHubGroups(
  call: LibraryCall,
  sources: readonly HubSource[],
  query: string,
  sort: string,
  categories: Readonly<Record<string, string>>,
): Promise<readonly HubGroup[]> {
  return Promise.all(
    sources
      .filter((one) => one.enabled)
      .map(async (source): Promise<HubGroup> => {
        const [listing, taxonomy] = await Promise.allSettled([
          call<HubPage & { error?: HubFailure }>('skill.hub.list', {
            sourceId: source.id,
            query,
            category: categories[source.id] ?? 'all',
            sort,
          }),
          call<{ categories: readonly { id: string; label: string }[] }>('skill.hub.categories', {
            sourceId: source.id,
          }),
        ]);
        if (listing.status === 'rejected') {
          return {
            source,
            items: [],
            next: null,
            error: {
              code: 'HUB_UNAVAILABLE',
              message:
                listing.reason instanceof Error
                  ? listing.reason.message
                  : '技能源暂时不可用。请重试。',
            },
          };
        }
        return {
          ...listing.value,
          source,
          ...(taxonomy.status === 'fulfilled'
            ? { categories: taxonomy.value.categories }
            : { categoryError: true }),
        };
      }),
  );
}
