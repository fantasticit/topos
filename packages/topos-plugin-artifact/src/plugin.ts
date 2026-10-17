import {
  promptContribution,
  runInterceptorContribution,
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { ARTIFACT_RUN_INTERCEPTOR } from './register.js';
import { ARTIFACT_PROMPT_FLAG, artifactPromptDir, artifactToolExtension } from './runtime.js';
import { ARTIFACT_TOOL_NAMES } from './tools/index.js';
import { ARTIFACT_CONTROL_METHODS, artifactControl } from './node/control.js';
import { artifactCliCommand, libraryCliCommand } from './node/cli-command.js';
import { artifactRunContribution } from './run-contribution.js';
import { LIBRARY_SURFACE_ID } from './surface/surface-id.js';
import { LIBRARY_CHANGED_TOPIC, libraryChangedTopic } from './library/change-topic.js';
import { COLLAB_CHANGED_TOPIC, collabChangedTopic } from './node/collab-topic.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const tools = toolExtensionContribution(artifactToolExtension());
    for (const toolId of ARTIFACT_TOOL_NAMES) {
      registrar.register('tool', toolId, tools);
    }
    registrar.register(
      'prompt',
      'artifacts',
      promptContribution({ ...artifactPromptDir(), flagNames: [ARTIFACT_PROMPT_FLAG] }),
    );
    for (const method of ARTIFACT_CONTROL_METHODS) {
      registrar.register('control', method, artifactControl);
    }
    registrar.register('cli-command', 'artifact', artifactCliCommand);
    registrar.register('cli-command', 'library', libraryCliCommand);
    registrar.register(
      'surface',
      LIBRARY_SURFACE_ID,
      Object.freeze({ entry: 'dist/surface-app/index.html' }),
    );
    registrar.register('topic', LIBRARY_CHANGED_TOPIC, libraryChangedTopic);
    registrar.register('topic', COLLAB_CHANGED_TOPIC, collabChangedTopic);
    registrar.register(
      'interceptor',
      ARTIFACT_RUN_INTERCEPTOR.id,
      runInterceptorContribution(ARTIFACT_RUN_INTERCEPTOR),
    );
    registrar.register('run', 'artifact-runtime', artifactRunContribution());
  },
});

export default plugin;
