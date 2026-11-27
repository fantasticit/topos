import type { ToposPluginModule } from '@topos/plugin-node-api';
import { provider } from './index.js';
const plugin: ToposPluginModule = {
  activate(registrar) {
    registrar.register('consumed-slot', '@topos/plugin-assistant-channels.connectors', provider);
  },
};
export default plugin;
