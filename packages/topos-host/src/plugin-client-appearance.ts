import {
  PLUGIN_CLIENT_APPEARANCE_CONFIG_KEY,
  type PluginClientAppearanceAccess,
} from '@topos/plugin-node-api';

import { readDesktopConfig, writeDesktopConfig, type DesktopAppearance } from './desktop-config.js';
import type { ToposHost } from './host.js';

/** 宿主只具体化稳定的客户端外观能力；不知道、也不判断由哪个插件消费。 */
export function pluginClientAppearanceExtension(
  host: ToposHost,
): Readonly<Record<string, PluginClientAppearanceAccess>> {
  return {
    [PLUGIN_CLIENT_APPEARANCE_CONFIG_KEY]: createPluginClientAppearanceAccess(host),
  };
}

export function createPluginClientAppearanceAccess(host: ToposHost): PluginClientAppearanceAccess {
  return {
    read: () =>
      (readDesktopConfig(host.process.home).appearance ?? {}) as unknown as Readonly<
        Record<string, unknown>
      >,
    write: (patch) => {
      writeDesktopConfig(host.process.home, { appearance: patch as DesktopAppearance });
    },
    changed: () => host.emitDesktop('appearance'),
  };
}
