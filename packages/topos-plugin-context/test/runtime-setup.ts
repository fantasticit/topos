import { registerModelVisibleEvent, registerRunInterceptor } from '@topos/core/extension';

import { workInjectionInterceptor } from '@work/runtime';

import { COMPACTION_SUMMARY_EVENT, projectCompactionSummary } from '@/events';
import { CONTEXT_RUN_INTERCEPTORS } from '@/register';

import { RUN_SLOT_EVENT, projectRunSlot, type RunSlotEvent } from './support/run-slot';

registerModelVisibleEvent(COMPACTION_SUMMARY_EVENT, projectCompactionSummary);
for (const interceptor of CONTEXT_RUN_INTERCEPTORS) {
  registerRunInterceptor(interceptor);
}

registerModelVisibleEvent<RunSlotEvent>(RUN_SLOT_EVENT, projectRunSlot);

// 工作项注入写入时内联封存模型投影（硬切 C4），不需要再登记投影器。
registerRunInterceptor(workInjectionInterceptor);
