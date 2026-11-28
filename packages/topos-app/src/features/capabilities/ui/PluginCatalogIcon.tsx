import { useState } from 'react';
import { BrandIcon } from '@topos/ui/shared/ui/BrandIcon.js';
import type { PluginCatalogRow } from '../model/plugin-catalog.js';
import { pluginCategoryGlyphOf } from './capability-identity.js';
import styles from './plugin-management.module.css';

/** 图像种子与语义图标均来自公开清单，不在平台判断插件身份。 */
export function PluginCatalogIcon({ row, size = 24 }: { row: PluginCatalogRow; size?: number }) {
  const icon = row.capability.icon;
  const Glyph = pluginCategoryGlyphOf(row);
  const seed = icon?.kind === 'brand' && typeof icon.name === 'string' ? icon.name : undefined;
  const [failed, setFailed] = useState<string>();
  const fallback = <Glyph size={size} strokeWidth={1.75} />;
  return (
    <span className={styles.glyph} data-catalog-glyph onErrorCapture={() => setFailed(seed)}>
      {seed !== undefined && failed === seed ? (
        fallback
      ) : (
        <BrandIcon seed={seed} size={size} fallback={fallback} />
      )}
    </span>
  );
}
