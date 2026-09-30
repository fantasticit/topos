import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { memoryContextReplayPayload } from './display.js';
import { MEMORY_CONTEXT_EVENT, projectMemoryContext } from './events.js';
import { memoryPromptDir } from './index.js';
import { MEMORY_RUN_INTERCEPTORS, memoryToolExtension } from './register.js';
import { MEMORY_TOOL_NAMES } from './repository-tools.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    for (const toolId of MEMORY_TOOL_NAMES) {
      registrar.register('tool', toolId, Object.freeze({ factory: memoryToolExtension, toolId }));
    }
    registrar.register('prompt', 'memory', memoryPromptDir());
    registrar.register(
      'event',
      MEMORY_CONTEXT_EVENT,
      Object.freeze({ project: projectMemoryContext, replayPayload: memoryContextReplayPayload }),
    );
    for (const interceptor of MEMORY_RUN_INTERCEPTORS) {
      registrar.register('interceptor', interceptor.id, interceptor);
    }
  },
});

export default plugin;
