import {
  catalogContribution,
  controlContribution,
  type PluginControlContext,
} from '@topos/plugin-node-api';
import type { ProcessContext } from '@topos/core';
import { requiredString } from '@topos/core/plugin-control';

import { storedSkinOf } from './control-params.js';
import { readUserSkins, removeUserSkin, writeUserSkin } from './store.js';
import fs from 'node:fs';
import { themesDirOf, userThemesLocation } from './user-themes.js';
import { MEDIA_CONTROL_METHODS, handleMediaControl } from './media-control.js';

export const APP_THEME_PACKS_CATALOG = 'installed-theme-library';

export const APP_THEME_CONTROL_METHODS = [
  ...MEDIA_CONTROL_METHODS,
  'theme.skin.save',
  'theme.skin.list',
  'theme.skin.reveal',
  'theme.skin.remove',
] as const;

/** 主题目录的落点：布局取自调用方的进程上下文（缺省时由 home 推出）。 */
function themesOf(context: {
  readonly home: string;
  readonly userId?: string | undefined;
  readonly runtime?: Pick<ProcessContext, 'layout'> | undefined;
}) {
  return userThemesLocation(
    { home: context.home, layout: context.runtime?.layout },
    context.userId,
  );
}

async function handleAppThemeControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if ((MEDIA_CONTROL_METHODS as readonly string[]).includes(method)) {
    return handleMediaControl(context, method, params);
  }
  if (method === 'theme.skin.reveal') {
    if (!context.nativeReveal) {
      throw new Error('当前环境不支持打开本机目录。');
    }
    const directory = themesDirOf(themesOf(context));
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    await context.nativeReveal.reveal(directory, false);
    return undefined;
  }
  if (method === 'theme.skin.list') {
    return readUserSkins(themesOf(context));
  }
  if (method === 'theme.skin.save') {
    const themes = themesOf(context);
    writeUserSkin(themes, storedSkinOf(themes, params));
    context.clientAppearance?.changed();
    return undefined;
  }
  removeUserSkin(themesOf(context), requiredString(params, 'id'));
  context.clientAppearance?.changed();
  return undefined;
}

export const appThemeControl = controlContribution(
  APP_THEME_CONTROL_METHODS,
  handleAppThemeControl,
);

export const appThemePacksCatalog = catalogContribution({
  read: async (context) => await readUserSkins(themesOf(context)),
});
