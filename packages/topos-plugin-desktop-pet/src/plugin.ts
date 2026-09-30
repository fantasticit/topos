import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { desktopPetToolExtension } from './runtime.js';
import { DESKTOP_PET_INSTALL_TOOL_NAME } from './tool.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register('tool', DESKTOP_PET_INSTALL_TOOL_NAME, desktopPetToolExtension());
  },
});

export default plugin;
