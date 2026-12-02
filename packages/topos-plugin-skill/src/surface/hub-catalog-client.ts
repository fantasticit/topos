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
  onGroup?: (group: HubGroup) => void,
): Promise<readonly HubGroup[]> {
  return Promise.all(
    sources
      .filter((one) => one.enabled)
      .map(async (source): Promise<HubGroup> => {
        const group = await load();
        onGroup?.(group);
        return group;
        async function load(): Promise<HubGroup> {
          const [listing, taxonomy] = await Promise.allSettled([
            hubRead(() =>
              call<HubPage & { error?: HubFailure }>('skill.hub.list', {
                sourceId: source.id,
                query,
                category: categories[source.id] ?? 'all',
                sort,
              }),
            ),
            hubRead(() =>
              call<{ categories: readonly { id: string; label: string }[] }>(
                'skill.hub.categories',
                {
                  sourceId: source.id,
                },
              ),
            ),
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
        }
      }),
  );
}

/** 显式请求期限，不把失联的宿主调用表现为永久加载。迟到应答由调用方代际丢弃。 */
export async function hubRead<T>(read: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('来源响应超时。请检查连接后重试，或在管理来源中停用此来源。')),
          25_000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
