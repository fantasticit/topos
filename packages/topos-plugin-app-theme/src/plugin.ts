import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { APP_THEME_TOOL_NAMES } from './config.js';
import { appThemeToolExtension } from './runtime.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    for (const toolId of APP_THEME_TOOL_NAMES) {
      registrar.register('tool', toolId, Object.freeze({ factory: appThemeToolExtension, toolId }));
    }
  },
});

export default plugin;
