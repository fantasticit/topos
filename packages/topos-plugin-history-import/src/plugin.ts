import { SETTINGS_SURFACE } from './settings-surface.js';
import type { ToposPluginModule } from '@topos/plugin-node-api';
import { historyControl, HISTORY_METHODS } from './node/control.js';
const plugin: ToposPluginModule = {
  activate(registrar) {
    registrar.register(
      'surface',
      SETTINGS_SURFACE.id,
      Object.freeze({
        definition: SETTINGS_SURFACE,
        entry: 'dist/surface-app/embedded.js',
        export: 'mountPluginSurface',
      }),
    );
    for (const method of HISTORY_METHODS) {
      registrar.register('control', method, historyControl);
    }
  },
};
export default plugin;
