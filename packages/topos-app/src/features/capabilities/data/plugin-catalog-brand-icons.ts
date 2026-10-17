import type { BrandIconSource } from '@topos/ui/shared/ui/BrandIcon.js';

/**
 * 目录行上的品牌图标（协议 1.9）。**宽进**：缺标识或图像的整条丢；图像只认内嵌 data URI，
 * 外链一律不认（向外部服务器泄露访问信息）。
 */
export interface PluginCatalogBrandIcon extends BrandIconSource {
  readonly id: string;
}

const INLINE_IMAGE = /^data:image\/(?:png|webp|svg\+xml);base64,/u;

function inlineImageOf(value: unknown): string | undefined {
  return typeof value === 'string' && INLINE_IMAGE.test(value) ? value : undefined;
}

function iconOf(value: unknown): PluginCatalogBrandIcon | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const row = value as Record<string, unknown>;
  const src = inlineImageOf(row.src);
  if (typeof row.id !== 'string' || row.id === '' || src === undefined) {
    return null;
  }
  const darkSrc = inlineImageOf(row.darkSrc);
  return { id: row.id, src, ...(darkSrc === undefined ? {} : { darkSrc }) };
}

export function catalogBrandIconsOf(value: unknown): readonly PluginCatalogBrandIcon[] {
  return (Array.isArray(value) ? value : []).flatMap((item) => {
    const parsed = iconOf(item);
    return parsed === null ? [] : [parsed];
  });
}

/**
 * 全部目录行的品牌图标按种子合成一张表；同一种子先到先得（目录顺序即决定顺序）。
 * 后到者被丢弃时输出一条 warn（含两个插件标识与种子），让撞种子的两份声明查得出来。
 */
export function brandIconMapOf(
  rows: readonly {
    readonly id?: string | undefined;
    readonly brandIcons?: readonly PluginCatalogBrandIcon[] | undefined;
  }[],
): ReadonlyMap<string, BrandIconSource> {
  const map = new Map<string, BrandIconSource>();
  const owners = new Map<string, string>();
  for (const row of rows) {
    for (const { id, ...icon } of row.brandIcons ?? []) {
      if (map.has(id)) {
        // eslint-disable-next-line no-console
        console.warn(
          `[topos] 品牌图标种子「${id}」被多个插件声明：沿用 ${owners.get(id) ?? '?'} 的声明，忽略 ${row.id ?? '?'} 的声明`,
        );
        continue;
      }
      map.set(id, icon);
      owners.set(id, row.id ?? '?');
    }
  }
  return map;
}
