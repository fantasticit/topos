import {
  agentExtensionContribution,
  runInterceptorContribution,
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { WORK_INJECTED_EVENT, projectWorkInjected, workInjectedReplayEntry } from './events.js';
import { WORK_EXECUTOR_SLOT } from './executors.js';
import {
  APPROVAL_PROMPT_FLAG,
  WORK_PROMPT_FLAG,
  workAgentExtension,
  workInjectionInterceptor,
  workPromptDir,
  workRunContribution,
  workToolExtension,
} from './runtime.js';
import { WORK_TOOL_NAMES } from './tools.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const tools = toolExtensionContribution(workToolExtension());
    for (const toolId of WORK_TOOL_NAMES) {
      registrar.register('tool', toolId, tools);
    }
    for (const promptId of [WORK_PROMPT_FLAG, APPROVAL_PROMPT_FLAG]) {
      registrar.register('prompt', promptId, workPromptDir());
    }
    registrar.register('event', WORK_INJECTED_EVENT, {
      project: projectWorkInjected,
      replayEntry: workInjectedReplayEntry,
    });
    registrar.register(
      'interceptor',
      workInjectionInterceptor.id,
      runInterceptorContribution(workInjectionInterceptor),
    );
    registrar.register(
      'interceptor',
      'work-agent-extension',
      agentExtensionContribution(workAgentExtension()),
    );
    registrar.register('run', 'work-runtime', workRunContribution());
    registrar.register(
      'provided-slot',
      WORK_EXECUTOR_SLOT,
      Object.freeze({ cardinality: 'many', scope: 'run' }),
    );
  },
});

export default plugin;
