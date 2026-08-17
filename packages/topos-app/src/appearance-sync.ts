import type { AppAction, AppState } from './app-state.js';
import type { HostBridge } from './host-bridge.js';
import type { SkinManifest } from './skin.js';

export async function pullAppearance(
  bridge: HostBridge,
  dispatch: (action: AppAction) => void,
): Promise<{ listed: readonly string[] }> {
  const settings = asSettings(await bridge.call('desktop.settings'));
  const skins = asSkins(await bridge.call('desktop.skin.list').catch(() => []));
  dispatch({ type: 'hydrate-appearance', skins, appearance: settings });
  return { listed: skins.map((skin) => skin.id) };
}

export type AppearanceSnapshot = Pick<AppState, 'scheme' | 'font' | 'typeSize' | 'skin'>;

export async function pushAppearance(bridge: HostBridge, state: AppearanceSnapshot): Promise<void> {
  if (state.skin.origin === 'user') {
    await bridge.call('desktop.skin.save', { ...state.skin });
  }
  await bridge.call('desktop.remember-appearance', {
    scheme: state.scheme,
    font: state.font,
    typeSize: state.typeSize,
    skinId: state.skin.id,
  });
}

function asSettings(value: unknown): {
  scheme?: AppState['scheme'];
  font?: string;
  typeSize?: number;
  skinId?: string;
} {
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  const appearance = (value as { appearance?: unknown }).appearance;
  if (typeof appearance !== 'object' || appearance === null) {
    return {};
  }
  const row = appearance as Record<string, unknown>;
  return {
    ...(row.scheme === 'light' || row.scheme === 'dark' ? { scheme: row.scheme } : {}),
    ...(typeof row.font === 'string' ? { font: row.font } : {}),
    ...(typeof row.typeSize === 'number' ? { typeSize: row.typeSize } : {}),
    ...(typeof row.skinId === 'string' ? { skinId: row.skinId } : {}),
  };
}

function asSkins(value: unknown): SkinManifest[] {
  return (Array.isArray(value) ? value : []).flatMap((row) => {
    const skin = asSkin(row);
    return skin === undefined ? [] : [skin];
  });
}

function asSkin(value: unknown): SkinManifest | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  const colors = row.colors;
  if (typeof colors !== 'object' || colors === null) {
    return undefined;
  }
  const palette = colors as Record<string, unknown>;
  if (
    typeof row.id !== 'string' ||
    typeof row.name !== 'string' ||
    (row.appearance !== 'light' && row.appearance !== 'dark') ||
    typeof palette.accent !== 'string' ||
    typeof palette.secondary !== 'string' ||
    typeof palette.surface !== 'string' ||
    typeof palette.text !== 'string'
  ) {
    return undefined;
  }
  return {
    schemaVersion: 1,
    id: row.id,
    name: row.name,
    origin: 'user',
    appearance: row.appearance,
    hero: typeof row.hero === 'string' ? row.hero : null,
    colors: {
      accent: palette.accent,
      secondary: palette.secondary,
      surface: palette.surface,
      text: palette.text,
    },
  };
}
