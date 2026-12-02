import { PROVIDER_METHODS, providerControl } from './node/provider-control.js';
import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';
import { INFERENCE_METHODS, inferenceControl } from './node/control.js';
const plugin: ToposPluginModule = {
  activate(registrar: PluginRegistrar) {
    for (const method of PROVIDER_METHODS) {
      registrar.register('control', method, providerControl);
    }
    for (const method of INFERENCE_METHODS) {
      registrar.register('control', method, inferenceControl);
    }
  },
};
export default plugin;
