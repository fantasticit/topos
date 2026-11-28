import { createChannelConnectionControl } from '@topos/plugin-assistant-channels';
import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { welinkProvider } from './index.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const connection = createChannelConnectionControl(welinkProvider.definition);
    connection.register(registrar);
    registrar.register(
      'consumed-slot',
      '@topos/plugin-assistant-channels.connectors',
      welinkProvider,
    );
  },
});

export default plugin;
