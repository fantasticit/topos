import { createChannelConnectionControl } from '@topos/plugin-assistant-channels/transport';
import type { ToposPluginModule } from '@topos/plugin-node-api';
import { provider } from './index.js';
const plugin: ToposPluginModule = {
  activate(registrar) {
    const connection = createChannelConnectionControl(provider.definition);
    connection.register(registrar);
    registrar.register('consumed-slot', '@topos/plugin-assistant-channels.connectors', provider);
  },
};
export default plugin;
