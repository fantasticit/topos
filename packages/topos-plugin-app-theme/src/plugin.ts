import {
  idleBackgroundLifecycle,
  backgroundServiceContribution,
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { APP_THEME_TOOL_NAMES } from './config.js';
import { APP_THEME_SURFACE } from './browser.js';
import {
  APP_THEME_CONTROL_METHODS,
  APP_THEME_PACKS_CATALOG,
  appThemeControl,
  appThemePacksCatalog,
} from './control.js';
import { appThemeToolExtension } from './runtime.js';
import { startThemeDirectoryWatch } from './watch.js';
import { backgroundProjection } from './background-projection.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const tools = toolExtensionContribution(appThemeToolExtension());
    for (const toolId of APP_THEME_TOOL_NAMES) {
      registrar.register('tool', toolId, tools);
    }
    for (const method of APP_THEME_CONTROL_METHODS) {
      registrar.register('control', method, appThemeControl);
    }
    registrar.register('catalog', APP_THEME_PACKS_CATALOG, appThemePacksCatalog);
    registrar.register('catalog', 'background-media', backgroundProjection);
    registrar.register(
      'surface',
      APP_THEME_SURFACE.id,
      Object.freeze({
        definition: APP_THEME_SURFACE,
        entry: 'dist/surface-app/embedded.js',
        export: 'mountPluginSurface',
      }),
    );
    registrar.register(
      'background-service',
      'theme-directory-watch',
      backgroundServiceContribution((context) => ({
        ...startThemeDirectoryWatch(context),
        lifecycle: idleBackgroundLifecycle,
      })),
    );
  },
});

export default plugin;
