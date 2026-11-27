import { SETTINGS_SURFACE } from './settings-surface.js';
import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';
import { INFERENCE_METHODS, inferenceControl } from './node/control.js';
const plugin: ToposPluginModule = {
  activate(registrar: PluginRegistrar) {
    registrar.register(
      'surface',
      SETTINGS_SURFACE.id,
      Object.freeze({
        definition: SETTINGS_SURFACE,
        entry: 'dist/surface-app/embedded.js',
        export: 'mountPluginSurface',
      }),
    );
    for (const method of INFERENCE_METHODS) {
      registrar.register('control', method, inferenceControl);
    }
  },
};
export default plugin;
