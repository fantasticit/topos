import { createChannelConnectionControl } from '@topos/plugin-assistant-channels';
import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { wecomProvider } from './index.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const connection = createChannelConnectionControl(wecomProvider.definition);
    connection.register(registrar);
    registrar.register(
      'consumed-slot',
      '@topos/plugin-assistant-channels.connectors',
      wecomProvider,
    );
  },
});

export default plugin;
