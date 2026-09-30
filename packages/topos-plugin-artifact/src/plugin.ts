import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { ARTIFACT_RUN_INTERCEPTOR } from './register.js';
import { artifactPromptDir, artifactToolExtension } from './runtime.js';
import { ARTIFACT_TOOL_NAMES } from './tools/index.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    for (const toolId of ARTIFACT_TOOL_NAMES) {
      registrar.register('tool', toolId, Object.freeze({ factory: artifactToolExtension, toolId }));
    }
    registrar.register('prompt', 'artifacts', artifactPromptDir());
    registrar.register('interceptor', ARTIFACT_RUN_INTERCEPTOR.id, ARTIFACT_RUN_INTERCEPTOR);
  },
});

export default plugin;
