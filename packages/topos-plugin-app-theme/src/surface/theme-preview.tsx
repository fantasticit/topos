import type { CSSProperties } from 'react';

import type { SurfaceThemePack } from './model.js';
import { previewStyleOf } from './theme-pack.js';
import { useLazyThemePreview } from './use-lazy-theme-preview.js';

function hasPreviewImage(pack: SurfaceThemePack): boolean {
  return typeof pack.hero === 'string' && pack.hero !== '';
}

export function ThemePreview(props: { readonly pack: SurfaceThemePack }) {
  const hasImage = hasPreviewImage(props.pack);
  const { ref, visible } = useLazyThemePreview(props.pack.id, hasImage);
  return (
    <span
      ref={ref}
      className="theme-preview"
      data-theme-preview={props.pack.id}
      style={previewStyleOf(props.pack, !hasImage || visible) as CSSProperties}
    />
  );
}
