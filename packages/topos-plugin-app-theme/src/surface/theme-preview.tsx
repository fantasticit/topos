import type { CSSProperties } from 'react';

import type { SurfaceThemePack } from './model.js';
import { previewStyleOf } from './theme-pack.js';
import { useLazyThemePreview } from './use-lazy-theme-preview.js';

function hasPreviewImage(pack: SurfaceThemePack): boolean {
  return typeof pack.hero === 'string' && pack.hero !== '';
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

function previewColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9A-F]{6}$/i.test(value) ? value : fallback;
}

function previewVariables(pack: SurfaceThemePack): CSSProperties {
  const colors = recordOf(pack.colors);
  return {
    '--theme-preview-side': previewColor(colors.secondary, '#D8D8DC'),
    '--theme-preview-line': previewColor(colors.text, '#6C6C74'),
    '--theme-preview-card': previewColor(colors.accent, '#E8E8EC'),
  } as CSSProperties;
}

export function ThemePreview(props: {
  readonly pack: SurfaceThemePack;
  readonly swatch?: boolean;
}) {
  const hasImage = !props.swatch && hasPreviewImage(props.pack);
  const { ref, visible } = useLazyThemePreview(props.pack.id, hasImage);
  return (
    <span
      ref={ref}
      className="theme-preview"
      data-theme-preview={props.pack.id}
      style={{
        ...previewVariables(props.pack),
        ...previewStyleOf(props.pack, !props.swatch && (!hasImage || visible)),
      }}
    >
      {hasImage ? null : (
        <>
          <i className="theme-preview-side" />
          <i className="theme-preview-line" />
          <i className="theme-preview-card" />
        </>
      )}
    </span>
  );
}
