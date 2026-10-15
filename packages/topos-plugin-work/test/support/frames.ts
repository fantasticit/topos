/**
 * 从一串 agent 事件里取出工作项帧的载荷。工作项事件在内核眼里是扩展帧（`$unknown`），
 * 按线上类型认领、取回原样保留的载荷。
 */
import type { AgentEvent } from '@core/protocol/events';

import { WORK_DELTA_EVENT, WORK_FOCUS_EVENT } from '@/wire/events';
import type { WorkDeltaEvent, WorkFocusEvent } from '@/wire/view';

export function payloadsOf<T>(events: readonly AgentEvent[], type: string): readonly T[] {
  return events.flatMap((event) =>
    event.type === '$unknown' && event.unknownType === type ? [event.payload as T] : [],
  );
}

export const deltasOf = (events: readonly AgentEvent[]): readonly WorkDeltaEvent[] =>
  payloadsOf<WorkDeltaEvent>(events, WORK_DELTA_EVENT);

export const focusesOf = (events: readonly AgentEvent[]): readonly WorkFocusEvent[] =>
  payloadsOf<WorkFocusEvent>(events, WORK_FOCUS_EVENT);
