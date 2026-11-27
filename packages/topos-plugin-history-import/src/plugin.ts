import type { ToposPluginModule } from '@topos/plugin-node-api';
import { historyControl, HISTORY_METHODS } from './node/control.js';
const plugin: ToposPluginModule = {
  activate(registrar) {
    for (const method of HISTORY_METHODS) {
      registrar.register('control', method, historyControl);
    }
  },
};
export default plugin;
