import type { CountMap, SessionRecords } from '@topos/core/observability';
import { SKILL_TOOL_NAME } from './tool.js';
/** 只统计明确指名的技能调用；目录查询仍只进入通用工具统计。 */
export function skillStatistics(records: SessionRecords): Readonly<Record<string, CountMap>> {
  const counts = new Map<string, number>();
  for (const { value: event } of records) {
    if (event.type !== 'assistant.message') {
      continue;
    }
    for (const call of event.toolCalls ?? []) {
      if (call.name !== SKILL_TOOL_NAME || typeof call.input !== 'object' || call.input === null) {
        continue;
      }
      const name = (call.input as Record<string, unknown>).name;
      if (typeof name === 'string' && name !== '') {
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
  }
  return { invocations: Object.fromEntries(counts) };
}
