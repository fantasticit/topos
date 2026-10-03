import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { DEFAULT_DESKTOP_PET_PREFERENCES, type DesktopPetPreferences } from '../preferences.js';

export function desktopPetPreferencesOf(value: unknown): DesktopPetPreferences {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return DEFAULT_DESKTOP_PET_PREFERENCES;
  }
  const row = value as Record<string, unknown>;
  return row.version === 1 &&
    typeof row.visible === 'boolean' &&
    typeof row.independent === 'boolean' &&
    typeof row.selectedPetId === 'string' &&
    typeof row.scale === 'number'
    ? (row as unknown as DesktopPetPreferences)
    : DEFAULT_DESKTOP_PET_PREFERENCES;
}

export async function readPreferences(client: PluginSurfaceClient): Promise<DesktopPetPreferences> {
  return desktopPetPreferencesOf(await client.callControl('desktop-pet.preferences.read'));
}

export async function savePreferences(
  client: PluginSurfaceClient,
  preferences: DesktopPetPreferences,
): Promise<DesktopPetPreferences> {
  return desktopPetPreferencesOf(
    await client.callControl('desktop-pet.preferences.write', { ...preferences }),
  );
}

export function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() !== '' ? error.message : fallback;
}
