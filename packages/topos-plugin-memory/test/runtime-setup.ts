import {
  registerExtensionReplayPayload,
  registerModelVisibleEvent,
  registerRunInterceptor,
} from '@topos/core/extension';

import { memoryContextReplayPayload } from '@/display';
import { MEMORY_CONTEXT_EVENT, projectMemoryContext, type MemoryContextEvent } from '@/events';
import { MEMORY_RUN_INTERCEPTORS } from '@/register';

registerModelVisibleEvent<MemoryContextEvent>(MEMORY_CONTEXT_EVENT, projectMemoryContext);
registerExtensionReplayPayload(MEMORY_CONTEXT_EVENT, (event) =>
  memoryContextReplayPayload((event as MemoryContextEvent).payload),
);
for (const interceptor of MEMORY_RUN_INTERCEPTORS) {
  registerRunInterceptor(interceptor);
}
