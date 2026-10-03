import {
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import {
  DESKTOP_PET_RUN_CONTRIBUTION,
  desktopPetRunContribution,
  desktopPetToolExtension,
} from './runtime.js';
import { DESKTOP_PET_CONTROL_METHODS, desktopPetControl } from './control.js';
import { DESKTOP_PET_INSTALL_TOOL_NAME } from './tool.js';
import { DESKTOP_PET_COMPOSER_SURFACE, DESKTOP_PET_SETTINGS_SURFACE } from './surfaces.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    for (const method of DESKTOP_PET_CONTROL_METHODS) {
      registrar.register('control', method, desktopPetControl);
    }
    registrar.register('run', DESKTOP_PET_RUN_CONTRIBUTION, desktopPetRunContribution);
    registrar.register(
      'tool',
      DESKTOP_PET_INSTALL_TOOL_NAME,
      toolExtensionContribution(desktopPetToolExtension()),
    );
    registrar.register(
      'surface',
      DESKTOP_PET_SETTINGS_SURFACE.id,
      Object.freeze({
        definition: DESKTOP_PET_SETTINGS_SURFACE,
        entry: './surface/settings.js',
        export: 'mount',
      }),
    );
    registrar.register(
      'surface',
      DESKTOP_PET_COMPOSER_SURFACE.id,
      Object.freeze({
        definition: DESKTOP_PET_COMPOSER_SURFACE,
        entry: './surface/composer.js',
        export: 'mount',
      }),
    );
  },
});

export default plugin;
