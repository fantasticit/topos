import { type ListedAsset } from '@/platform/host/contracts/asset-listings.js';

/**
 * 按名字或描述子串收窄。**没有描述的条目仍能靠名字命中**——手写、没写适用时机
 * 的那一份不该在搜索框里消失。
 */
export function filterListedAssets(
  items: readonly ListedAsset[],
  query: string,
): readonly ListedAsset[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') {
    return items;
  }
  return items.filter((item) => matchesAsset(item, needle));
}

function matchesAsset(item: ListedAsset, needle: string): boolean {
  return (
    item.name.toLowerCase().includes(needle) ||
    (item.displayName ?? '').toLowerCase().includes(needle) ||
    (item.description ?? '').toLowerCase().includes(needle)
  );
}
