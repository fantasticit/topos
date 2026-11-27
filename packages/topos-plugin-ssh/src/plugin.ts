import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';
import { sshControl, SSH_METHODS } from './control.js';
const plugin: ToposPluginModule = {
  activate(registrar: PluginRegistrar) {
    for (const method of SSH_METHODS) {
      registrar.register('control', method, sshControl);
    }
  },
};
export default plugin;
