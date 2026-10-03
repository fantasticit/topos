import {
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { desktopPetToolExtension } from './runtime.js';
import { DESKTOP_PET_CONTROL_METHODS, desktopPetControl } from './control.js';
import { DESKTOP_PET_INSTALL_TOOL_NAME } from './tool.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    for (const method of DESKTOP_PET_CONTROL_METHODS) {
      registrar.register('control', method, desktopPetControl);
    }
    registrar.register(
      'tool',
      DESKTOP_PET_INSTALL_TOOL_NAME,
      toolExtensionContribution(desktopPetToolExtension()),
    );
  },
});

export default plugin;
