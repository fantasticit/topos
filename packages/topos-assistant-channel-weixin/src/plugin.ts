import { createChannelConnectionControl } from '@topos/plugin-assistant-channels';
import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { weixinProvider } from './index.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const connection = createChannelConnectionControl(weixinProvider.definition);
    connection.register(registrar);
    registrar.register(
      'consumed-slot',
      '@topos/plugin-assistant-channels.connectors',
      weixinProvider,
    );
  },
});

export default plugin;
