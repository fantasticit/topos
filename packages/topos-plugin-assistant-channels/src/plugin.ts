import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

export const ASSISTANT_CONNECTOR_SLOT = '@topos/plugin-assistant-channels.connectors';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register(
      'provided-slot',
      ASSISTANT_CONNECTOR_SLOT,
      Object.freeze({ cardinality: 'many', scope: 'process' }),
    );
  },
});

export default plugin;
