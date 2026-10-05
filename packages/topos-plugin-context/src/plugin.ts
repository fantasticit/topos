import {
  promptContribution,
  runInterceptorContribution,
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import {
  COMPACTION_FINISHED_EVENT,
  COMPACTION_STARTED_EVENT,
  COMPACTION_SUMMARY_EVENT,
  compactionFinishedReplayEntry,
  compactionStartedReplayEntry,
  compactionSummaryReplayEntry,
  projectCompactionSummary,
} from './events.js';
import { contextPromptDir } from './index.js';
import { CONTEXT_USAGE_METHODS, contextUsageControl } from './context-usage-control.js';
import { blobReadToolExtension, CONTEXT_RUN_INTERCEPTORS } from './register.js';
import { contextRunContribution } from './run-contribution.js';
import { CONTEXT_PROMPT_FLAG } from './runtime.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register('tool', 'blob_read', toolExtensionContribution(blobReadToolExtension()));
    registrar.register(
      'prompt',
      'context',
      promptContribution({ ...contextPromptDir(), flagNames: [CONTEXT_PROMPT_FLAG] }),
    );
    registrar.register('run', 'context-runtime', contextRunContribution());
    registrar.register('event', COMPACTION_SUMMARY_EVENT, {
      project: projectCompactionSummary,
      replayEntry: compactionSummaryReplayEntry,
    });
    registrar.register('event', COMPACTION_STARTED_EVENT, {
      replayEntry: compactionStartedReplayEntry,
    });
    registrar.register('event', COMPACTION_FINISHED_EVENT, {
      replayEntry: compactionFinishedReplayEntry,
    });
    for (const interceptor of CONTEXT_RUN_INTERCEPTORS) {
      registrar.register('interceptor', interceptor.id, runInterceptorContribution(interceptor));
    }
    for (const method of CONTEXT_USAGE_METHODS) {
      registrar.register('control', method, contextUsageControl);
    }
  },
});

export default plugin;
