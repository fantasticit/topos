import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import {
  decodeDesktopPetPreferences,
  DEFAULT_DESKTOP_PET_PREFERENCES,
  type DesktopPetPreferences,
} from '../preferences.js';

export function desktopPetPreferencesOf(value: unknown): DesktopPetPreferences {
  return decodeDesktopPetPreferences(value) ?? DEFAULT_DESKTOP_PET_PREFERENCES;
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
