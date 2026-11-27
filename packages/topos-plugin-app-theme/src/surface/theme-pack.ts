import type { AppearanceSurfaceSnapshot, SurfaceThemePack } from './model.js';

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

function recordOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

function color(value: unknown): string | undefined {
  return typeof value === 'string' && /^#[0-9A-F]{6}$/i.test(value)
    ? value.toUpperCase()
    : undefined;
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
