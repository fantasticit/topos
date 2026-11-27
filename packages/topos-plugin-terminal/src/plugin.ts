import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';
import { createTerminalControl, TERMINAL_METHODS } from './control.js';
const plugin: ToposPluginModule = {
  activate(registrar: PluginRegistrar) {
    const control = createTerminalControl();
    for (const method of TERMINAL_METHODS) {
      registrar.register('control', method, control);
    }
  },
};
export default plugin;
