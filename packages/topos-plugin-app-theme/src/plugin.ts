import {
  backgroundServiceContribution,
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { APP_THEME_TOOL_NAMES } from './config.js';
import { appThemeToolExtension } from './runtime.js';
import { startThemeDirectoryWatch } from './watch.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const tools = toolExtensionContribution(appThemeToolExtension());
    for (const toolId of APP_THEME_TOOL_NAMES) {
      registrar.register('tool', toolId, tools);
    }
    registrar.register(
      'background-service',
      'theme-directory-watch',
      backgroundServiceContribution(startThemeDirectoryWatch),
    );
  },
});

export default plugin;
