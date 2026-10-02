import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { TRAJECTORY_SURFACE } from './browser.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register(
      'surface',
      TRAJECTORY_SURFACE.id,
      Object.freeze({
        definition: TRAJECTORY_SURFACE,
        entry: './surface/standalone.js',
        export: 'mountTrajectorySurface',
      }),
    );
  },
});

export default plugin;
