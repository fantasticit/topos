import {
  runInterceptorContribution,
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { ARTIFACT_RUN_INTERCEPTOR } from './register.js';
import { artifactPromptDir, artifactToolExtension } from './runtime.js';
import { ARTIFACT_TOOL_NAMES } from './tools/index.js';
import { ARTIFACT_CONTROL_METHODS, artifactControl } from './node/control.js';
import { artifactCliCommand, libraryCliCommand } from './node/cli-command.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const tools = toolExtensionContribution(artifactToolExtension());
    for (const toolId of ARTIFACT_TOOL_NAMES) {
      registrar.register('tool', toolId, tools);
    }
    registrar.register('prompt', 'artifacts', artifactPromptDir());
    for (const method of ARTIFACT_CONTROL_METHODS) {
      registrar.register('control', method, artifactControl);
    }
    registrar.register('cli-command', 'artifact', artifactCliCommand);
    registrar.register('cli-command', 'library', libraryCliCommand);
    registrar.register(
      'interceptor',
      ARTIFACT_RUN_INTERCEPTOR.id,
      runInterceptorContribution(ARTIFACT_RUN_INTERCEPTOR),
    );
  },
});

export default plugin;
