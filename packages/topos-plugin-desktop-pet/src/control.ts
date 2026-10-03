import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { readUserPets } from './store.js';
import { readDesktopPetPreferences, writeDesktopPetPreferences } from './preferences.js';

export const DESKTOP_PET_CONTROL_METHODS = [
  'desktop-pet.preferences.read',
  'desktop-pet.preferences.write',
  'desktop-pet.pets.list',
] as const;

async function handleDesktopPetControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === 'desktop-pet.pets.list') {
    return readUserPets(context.home);
  }
  if (context.runtime === undefined) {
    throw new Error('当前宿主没有提供插件配置存储，无法管理桌面宠物。');
  }
  if (method === 'desktop-pet.preferences.read') {
    return readDesktopPetPreferences(context.runtime.docs);
  }
  return writeDesktopPetPreferences(context.runtime.docs, params);
}

export const desktopPetControl = controlContribution(
  DESKTOP_PET_CONTROL_METHODS,
  handleDesktopPetControl,
);
