import type { ListedAsset } from './live-state.js';

const FEATURED_TAKE = 4;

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
    (item.description ?? '').toLowerCase().includes(needle)
  );
}

export function featuredAssets(
  items: readonly ListedAsset[],
  offset: number,
): readonly ListedAsset[] {
  const described = items.filter(
    (item) => item.description !== undefined && item.description !== '',
  );
  return rotateAssets(described, offset).slice(0, Math.min(FEATURED_TAKE, described.length));
}

export function rotateAssets<T>(items: readonly T[], offset: number): readonly T[] {
  if (items.length === 0) {
    return items;
  }
  const shift = ((offset % items.length) + items.length) % items.length;
  return [...items.slice(shift), ...items.slice(0, shift)];
}
