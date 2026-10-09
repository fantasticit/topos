import { registerModelVisibleEvent, registerRunInterceptor } from '@topos/core/extension';

import { WORK_INJECTED_EVENT, projectWorkInjected } from '@work/events';
import { workInjectionInterceptor } from '@work/runtime';

import { CONTEXT_RUN_INTERCEPTORS } from '@/register';

import { RUN_SLOT_EVENT, projectRunSlot, type RunSlotEvent } from './support/run-slot';

for (const interceptor of CONTEXT_RUN_INTERCEPTORS) {
  registerRunInterceptor(interceptor);
}

registerModelVisibleEvent<RunSlotEvent>(RUN_SLOT_EVENT, projectRunSlot);

registerModelVisibleEvent(WORK_INJECTED_EVENT, projectWorkInjected);
registerRunInterceptor(workInjectionInterceptor);
