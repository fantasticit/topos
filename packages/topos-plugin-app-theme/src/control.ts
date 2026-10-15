import {
  catalogContribution,
  controlContribution,
  type PluginControlContext,
} from '@topos/plugin-node-api';
import { requiredString } from '@topos/core/plugin-control';

import { storedSkinOf } from './control-params.js';
import { readUserSkins, removeUserSkin, writeUserSkin } from './store.js';

export const APP_THEME_PACKS_CATALOG = 'installed-theme-library';

export const APP_THEME_CONTROL_METHODS = [
  'theme.skin.save',
  'theme.skin.list',
  'theme.skin.remove',
] as const;

async function handleAppThemeControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === 'theme.skin.list') {
    return readUserSkins(context.home);
  }
  if (method === 'theme.skin.save') {
    writeUserSkin(context.home, storedSkinOf(context.home, params));
    context.clientAppearance?.changed();
    return undefined;
  }
  removeUserSkin(context.home, requiredString(params, 'id'));
  context.clientAppearance?.changed();
  return undefined;
}

export const appThemeControl = controlContribution(
  APP_THEME_CONTROL_METHODS,
  handleAppThemeControl,
);

export const appThemePacksCatalog = catalogContribution({
  read: async (context) => await readUserSkins(context.home),
});
