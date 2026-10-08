import { registerModelVisibleEvent, registerRunInterceptor } from '@topos/core/extension';

import { MEMORY_CONTEXT_EVENT, projectMemoryContext, type MemoryContextEvent } from '@/events';
import { MEMORY_RUN_INTERCEPTORS } from '@/register';

registerModelVisibleEvent<MemoryContextEvent>(MEMORY_CONTEXT_EVENT, projectMemoryContext);
for (const interceptor of MEMORY_RUN_INTERCEPTORS) {
  registerRunInterceptor(interceptor);
}
