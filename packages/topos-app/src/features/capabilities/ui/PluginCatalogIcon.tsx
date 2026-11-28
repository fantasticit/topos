import { BrandIcon } from '@topos/ui/shared/ui/BrandIcon.js';
import type { PluginCatalogRow } from '../model/plugin-catalog.js';
import { pluginCategoryGlyphOf } from './capability-identity.js';

/** 图像种子与语义图标均来自公开清单，不在平台判断插件身份。 */
export function PluginCatalogIcon({ row, size = 24 }: { row: PluginCatalogRow; size?: number }) {
  const icon = row.capability.icon;
  const Glyph = pluginCategoryGlyphOf(row);
  return (
    <BrandIcon
      seed={icon?.kind === 'brand' && typeof icon.name === 'string' ? icon.name : undefined}
      size={size}
      fallback={<Glyph size={size} />}
    />
  );
}
