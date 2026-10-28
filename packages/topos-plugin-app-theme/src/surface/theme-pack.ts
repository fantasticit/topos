import type { AppearanceSurfaceSnapshot, SurfaceThemePack } from './model.js';

export interface SurfaceOverlay {
  readonly maskColor: string;
  readonly maskOpacity: number;
  readonly panelOpacity: number;
}

export type SurfaceOverlayPatch = Partial<SurfaceOverlay>;

export function installedThemePack(
  snapshot: AppearanceSurfaceSnapshot,
  pack: SurfaceThemePack,
): AppearanceSurfaceSnapshot {
  const exists = snapshot.themePacks.some((entry) => entry.id === pack.id);
  return {
    ...snapshot,
    appearance: { ...snapshot.appearance, themeId: pack.id },
    themePacks: exists
      ? snapshot.themePacks.map((entry) => (entry.id === pack.id ? pack : entry))
      : [...snapshot.themePacks, pack],
  };
}

export function removedThemePack(
  snapshot: AppearanceSurfaceSnapshot,
  id: string,
): AppearanceSurfaceSnapshot {
  const themePacks = snapshot.themePacks.filter((entry) => entry.id !== id);
  const fallback = themePacks.find((entry) => entry.origin === 'native') ?? themePacks[0];
  return {
    ...snapshot,
    appearance:
      snapshot.appearance.themeId === id && fallback !== undefined
        ? { ...snapshot.appearance, themeId: fallback.id }
        : snapshot.appearance,
    themePacks,
  };
}

const DEFAULT_OVERLAY: Readonly<Record<'light' | 'dark', SurfaceOverlay>> = {
  light: { maskColor: '#FFFFFF', maskOpacity: 0.46, panelOpacity: 0.4 },
  dark: { maskColor: '#000000', maskOpacity: 0.52, panelOpacity: 0.4 },
};

function recordOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

function unit(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : undefined;
}

function color(value: unknown): string | undefined {
  return typeof value === 'string' && /^#[0-9A-F]{6}$/i.test(value)
    ? value.toUpperCase()
    : undefined;
}

export function hasWallpaper(pack: SurfaceThemePack): boolean {
  return pack.origin !== 'native' && typeof pack.hero === 'string' && pack.hero !== '';
}

export function overlayOf(pack: SurfaceThemePack, scheme: 'light' | 'dark'): SurfaceOverlay {
  const composition = recordOf(pack.heroComposition);
  const fallback = DEFAULT_OVERLAY[scheme];
  return {
    maskColor: color(composition.maskColor) ?? fallback.maskColor,
    maskOpacity: unit(composition.maskOpacity) ?? fallback.maskOpacity,
    panelOpacity: unit(composition.panelOpacity) ?? fallback.panelOpacity,
  };
}

/** 只改叠加三格；主题作者给的焦点与安全区原样保留。 */
export function themePackWithOverlay(
  pack: SurfaceThemePack,
  patch: SurfaceOverlayPatch,
): SurfaceThemePack {
  const composition = { ...recordOf(pack.heroComposition), ...patch };
  return { ...pack, heroComposition: composition };
}

/** 恢复默认只撤销用户可调的三格，不动图片构图。 */
export function themePackWithoutOverlay(pack: SurfaceThemePack): SurfaceThemePack {
  const composition = { ...recordOf(pack.heroComposition) };
  delete composition.maskColor;
  delete composition.maskOpacity;
  delete composition.panelOpacity;
  if (Object.keys(composition).length === 0) {
    const next = { ...pack };
    delete next.heroComposition;
    return next;
  }
  return { ...pack, heroComposition: composition };
}

export function previewStyleOf(
  pack: SurfaceThemePack,
  includeImage = true,
): Readonly<Record<string, string>> {
  const colors = recordOf(pack.colors);
  const surface = color(colors.surface) ?? '#808080';
  return includeImage && typeof pack.hero === 'string' && pack.hero !== ''
    ? { backgroundColor: surface, backgroundImage: `url(${JSON.stringify(pack.hero)})` }
    : { backgroundColor: surface };
}
