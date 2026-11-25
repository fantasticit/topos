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
} from './events.js';
import { contextPromptDir } from './index.js';
import { CONTEXT_USAGE_METHODS, contextUsageControl } from './context-usage-control.js';
import {
  blobReadToolExtension,
  contextSearchToolExtension,
  CONTEXT_RUN_INTERCEPTORS,
} from './register.js';
import { contextRunContribution } from './run-contribution.js';
import { CONTEXT_USAGE_SURFACE } from './usage-method.js';
import { CONTEXT_PROMPT_FLAG } from './runtime.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register('tool', 'blob_read', toolExtensionContribution(blobReadToolExtension()));
    registrar.register(
      'tool',
      'context_search',
      toolExtensionContribution(contextSearchToolExtension()),
    );
    registrar.register(
      'prompt',
      'context-management',
      promptContribution({ ...contextPromptDir(), flagNames: [CONTEXT_PROMPT_FLAG] }),
    );
    registrar.register('run', 'context-runtime', contextRunContribution());
    // 模型判定内联封存在摘要事件里（`events.ts`），这里只登记诊断页的通用条目。
    registrar.register('event', COMPACTION_SUMMARY_EVENT, {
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
    // 输入框工具条上的用量入口（design §23.11）：平台按清单把它画成触发钮 + 浮层。
    registrar.register(
      'surface',
      CONTEXT_USAGE_SURFACE.id,
      Object.freeze({
        definition: CONTEXT_USAGE_SURFACE,
        entry: './surface/composer.js',
        export: 'mount',
      }),
    );
  },
});

export default plugin;
