import {
  PLUGIN_APPEARANCE_THEME_PACKS_METHOD,
  controlContribution,
  type PluginControlContext,
} from '@topos/plugin-node-api';
import { requiredString } from '@topos/core/plugin-control';

import { storedSkinOf } from './control-params.js';
import { readUserSkins, removeUserSkin, writeUserSkin } from './store.js';

export const APP_THEME_CONTROL_METHODS = [
  PLUGIN_APPEARANCE_THEME_PACKS_METHOD,
  'theme.skin.save',
  'theme.skin.list',
  'theme.skin.remove',
] as const;

async function handleAppThemeControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === PLUGIN_APPEARANCE_THEME_PACKS_METHOD || method === 'theme.skin.list') {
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
