import {
  registerExtensionReplayPayload,
  registerModelVisibleEvent,
  registerRunInterceptor,
} from '@topos/core/extension';

import { memoryContextReplayPayload } from '@memory/display';
import {
  MEMORY_CONTEXT_EVENT,
  projectMemoryContext,
  type MemoryContextEvent,
} from '@memory/events';
import { MEMORY_RUN_INTERCEPTORS } from '@memory/register';
import { WORK_INJECTED_EVENT, projectWorkInjected } from '@work/events';
import { workInjectionInterceptor } from '@work/runtime';

import { COMPACTION_SUMMARY_EVENT, projectCompactionSummary } from '@/events';
import { CONTEXT_RUN_INTERCEPTORS } from '@/register';

registerModelVisibleEvent(COMPACTION_SUMMARY_EVENT, projectCompactionSummary);
for (const interceptor of CONTEXT_RUN_INTERCEPTORS) {
  registerRunInterceptor(interceptor);
}

registerModelVisibleEvent<MemoryContextEvent>(MEMORY_CONTEXT_EVENT, projectMemoryContext);
registerExtensionReplayPayload(MEMORY_CONTEXT_EVENT, (event) =>
  memoryContextReplayPayload((event as MemoryContextEvent).payload),
);
for (const interceptor of MEMORY_RUN_INTERCEPTORS) {
  registerRunInterceptor(interceptor);
}

registerModelVisibleEvent(WORK_INJECTED_EVENT, projectWorkInjected);
registerRunInterceptor(workInjectionInterceptor);
