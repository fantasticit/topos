import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';
import { VOICE_METHODS, voiceControl } from './control.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    for (const method of VOICE_METHODS) {
      registrar.register('control', method, voiceControl);
    }
  },
});
export default plugin;
