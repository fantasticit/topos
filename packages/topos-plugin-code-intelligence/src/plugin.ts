import { surfaceContributions } from './surface/contributions.js';
import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';
import { codeControl, CODE_METHODS } from './control.js';
const plugin: ToposPluginModule = {
  activate(registrar: PluginRegistrar) {
    for (const surface of surfaceContributions) {
      registrar.register('surface', surface.definition.id, surface);
    }
    for (const method of CODE_METHODS) {
      registrar.register('control', method, codeControl);
    }
  },
};
export default plugin;
