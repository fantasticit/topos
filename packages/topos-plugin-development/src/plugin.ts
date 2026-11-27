import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';
import { developmentControl, DEVELOPMENT_METHODS } from './control.js';
const plugin: ToposPluginModule = {
  activate(registrar: PluginRegistrar) {
    for (const method of DEVELOPMENT_METHODS) {
      registrar.register('control', method, developmentControl);
    }
  },
};
export default plugin;
