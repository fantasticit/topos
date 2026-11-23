import type { Projection } from './model-visible.js';
import type { ExtensionEvent } from './types.js';

export const TIME_GUIDANCE_EVENT = 'topos.time.guidance';

export type TimeGuidanceEvent = Omit<ExtensionEvent, 'extType' | 'payload'> & {
  readonly extType: typeof TIME_GUIDANCE_EVENT;
  readonly payload: { readonly runId: string; readonly text: string };
};

export function timeGuidanceEvent(runId: string): TimeGuidanceEvent {
  return {
    type: 'extension',
    extType: TIME_GUIDANCE_EVENT,
    payload: {
      runId,
      text: '本次运行进入收尾时间。请根据已经取得的结果直接答复，说明完成了什么、实际验证了什么，以及哪些事项尚未完成或验证。',
    },
  };
}

export function projectTimeGuidance(event: TimeGuidanceEvent): Projection {
  return {
    kind: 'slot',
    slot: TIME_GUIDANCE_EVENT,
    role: 'user',
    audience: { runId: event.payload.runId },
    content: [{ kind: 'text', text: event.payload.text }],
  };
}
