import { surfaceContributions } from './surface/contributions.js';
import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';
import { developmentControl, DEVELOPMENT_METHODS } from './control.js';
const plugin: ToposPluginModule = {
  activate(registrar: PluginRegistrar) {
    for (const surface of surfaceContributions) {
      registrar.register('surface', surface.definition.id, surface);
    }
    for (const method of DEVELOPMENT_METHODS) {
      registrar.register('control', method, developmentControl);
    }
  },
};
export default plugin;
