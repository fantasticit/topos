import {
  runInterceptorContribution,
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { COMPACTION_SUMMARY_EVENT, projectCompactionSummary } from './events.js';
import { contextPromptDir } from './index.js';
import { blobReadToolExtension, CONTEXT_RUN_INTERCEPTORS } from './register.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register('tool', 'blob_read', toolExtensionContribution(blobReadToolExtension()));
    registrar.register('prompt', 'context', contextPromptDir());
    registrar.register('event', COMPACTION_SUMMARY_EVENT, projectCompactionSummary);
    for (const interceptor of CONTEXT_RUN_INTERCEPTORS) {
      registrar.register('interceptor', interceptor.id, runInterceptorContribution(interceptor));
    }
  },
});

export default plugin;
