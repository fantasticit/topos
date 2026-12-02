import { instanceMemoryControl, MEMORY_INSTANCE_METHODS } from './instance-memory.js';
import {
  promptContribution,
  runInterceptorContribution,
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { MEMORY_CONTEXT_EVENT, memoryContextReplayEntry, projectMemoryContext } from './events.js';
import { memoryPromptDir } from './index.js';
import { MEMORY_RUN_INTERCEPTORS, memoryToolExtension } from './register.js';
import { MEMORY_PROMPT_FLAG } from './runtime.js';
import { MEMORY_TOOL_NAMES } from './repository-tools.js';
import { WORK_EXECUTOR_SLOT } from '@topos/plugin-work';
import { memoryProposalWorkExecutorProvider } from './proposal-work-provider.js';
import { MEMORY_CONTROL_METHODS, memoryControl } from './node/control.js';
import { createMemoryProposalOwner } from './proposal-owner.js';
import { MEMORY_SETTINGS_SURFACE } from './settings-surface.js';
import { memorySessionContext } from './session-context.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const proposalOwner = createMemoryProposalOwner();
    for (const method of MEMORY_INSTANCE_METHODS) {
      registrar.register('control', method, instanceMemoryControl);
    }
    const tools = toolExtensionContribution(memoryToolExtension());
    for (const toolId of MEMORY_TOOL_NAMES) {
      registrar.register('tool', toolId, tools);
    }
    registrar.register(
      'prompt',
      'memory',
      promptContribution({ ...memoryPromptDir(), flagNames: [MEMORY_PROMPT_FLAG] }),
    );
    registrar.register(
      'event',
      MEMORY_CONTEXT_EVENT,
      Object.freeze({
        project: projectMemoryContext,
        replayEntry: memoryContextReplayEntry,
      }),
    );
    for (const interceptor of MEMORY_RUN_INTERCEPTORS) {
      registrar.register('interceptor', interceptor.id, runInterceptorContribution(interceptor));
    }
    registrar.register('run', 'memory-model-context', proposalOwner.run);
    registrar.register('session-context', 'memory-recall', memorySessionContext);
    registrar.register('background-service', 'memory-proposal-owner', proposalOwner.background);
    registrar.register('consumed-slot', WORK_EXECUTOR_SLOT, memoryProposalWorkExecutorProvider);
    for (const method of MEMORY_CONTROL_METHODS) {
      registrar.register('control', method, memoryControl);
    }
    registrar.register(
      'surface',
      MEMORY_SETTINGS_SURFACE.id,
      Object.freeze({
        definition: MEMORY_SETTINGS_SURFACE,
        entry: 'dist/surface-app/embedded.js',
        export: 'mountPluginSurface',
      }),
    );
  },
});

export default plugin;
