import type { CountMap, SessionRecords } from '@topos/core/observability';
import { SUBAGENT_REPORT_EVENT } from '../events.js';
/** 成功、失败与中断报告均计数，未指名专家的报告只进入总量。 */
export function subagentStatistics(records: SessionRecords): Readonly<Record<string, CountMap>> {
  const experts = new Map<string, number>();
  let total = 0;
  for (const { value: event } of records) {
    if (event.type !== SUBAGENT_REPORT_EVENT) {
      continue;
    }
    total += 1;
    if (event.expert !== undefined) {
      experts.set(event.expert, (experts.get(event.expert) ?? 0) + 1);
    }
  }
  return { experts: Object.fromEntries(experts), reports: { total } };
}
