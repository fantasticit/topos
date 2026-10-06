import type { DocKey, DocStore } from '@topos/core';

import { isDesktopPetScale } from './browser/scale.js';

export const DESKTOP_PET_PREFERENCES_KEY = 'plugin-settings/desktop-pet.json' as DocKey;

export interface DesktopPetPreferences {
  readonly version: 1;
  readonly visible: boolean;
  readonly independent: boolean;
  readonly selectedPetId: string;
  readonly scale: number;
}

export const DEFAULT_DESKTOP_PET_PREFERENCES: DesktopPetPreferences = Object.freeze({
  version: 1,
  visible: true,
  independent: false,
  selectedPetId: 'mai-senpai',
  scale: 1,
});

export function decodeDesktopPetPreferences(value: unknown): DesktopPetPreferences | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const row = value as Record<string, unknown>;
  return row.version === 1 &&
    typeof row.visible === 'boolean' &&
    typeof row.independent === 'boolean' &&
    typeof row.selectedPetId === 'string' &&
    row.selectedPetId.trim() !== '' &&
    isDesktopPetScale(row.scale)
    ? {
        version: 1,
        visible: row.visible,
        independent: row.independent,
        selectedPetId: row.selectedPetId,
        scale: row.scale,
      }
    : null;
}

function draftOf(value: unknown): DesktopPetPreferences | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  return decodeDesktopPetPreferences({ ...(value as Record<string, unknown>), version: 1 });
}

export async function readDesktopPetPreferences(docs: DocStore): Promise<DesktopPetPreferences> {
  const raw = await docs.read(DESKTOP_PET_PREFERENCES_KEY);
  if (raw === null) {
    return DEFAULT_DESKTOP_PET_PREFERENCES;
  }
  try {
    return decodeDesktopPetPreferences(JSON.parse(raw)) ?? DEFAULT_DESKTOP_PET_PREFERENCES;
  } catch {
    return DEFAULT_DESKTOP_PET_PREFERENCES;
  }
}

export async function writeDesktopPetPreferences(
  docs: DocStore,
  value: unknown,
): Promise<DesktopPetPreferences> {
  const preferences = draftOf(value);
  if (preferences === null) {
    throw new Error('桌面宠物设置无效：请检查显示状态、窗口模式、宠物选择和显示大小。');
  }
  await docs.write(DESKTOP_PET_PREFERENCES_KEY, `${JSON.stringify(preferences, null, 2)}\n`);
  return preferences;
}
