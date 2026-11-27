import { surfaceContributions } from './surface/contributions.js';
import { localMailControl, LOCAL_MAIL_METHODS } from './local-drafts.js';
import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { connector } from './index.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    for (const surface of surfaceContributions) {
      registrar.register('surface', surface.definition.id, surface);
    }
    for (const method of LOCAL_MAIL_METHODS) {
      registrar.register('control', method, localMailControl);
    }
    registrar.register('consumed-slot', '@topos/plugin-mcp.connectors', connector);
  },
});

export default plugin;
