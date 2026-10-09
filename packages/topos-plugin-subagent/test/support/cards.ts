/**
 * 用例读本插件线上与日志痕迹的小工具：实时卡（键控描述符帧）与报告事件。
 *
 * 判据只认本插件的命名空间类型（`./wire`），不认任何平台字段之外的东西。
 */
import type { AgentEvent } from '@core/protocol/events';
import type { ExtensionDisplay } from '@core/protocol/presentation';
import type { SessionEvent } from '@core/session/types';

import { subagentReportPayloadOf, type SubagentReportPayload } from '@/events';
import { SUBAGENT_CARD_EVENT } from '@/wire';

/** 帧流里本插件发的实时卡，按发出顺序。 */
export function cardsOf(frames: readonly AgentEvent[]): readonly ExtensionDisplay[] {
  return frames.flatMap((frame) =>
    frame.type === '$unknown' && frame.unknownType === SUBAGENT_CARD_EVENT
      ? [(frame.payload as { readonly display: ExtensionDisplay }).display]
      : [],
  );
}

/** 已收尾的那几张卡（活动摘要的状态不再是运行中）。 */
export function settledCardsOf(frames: readonly AgentEvent[]): readonly ExtensionDisplay[] {
  return cardsOf(frames).filter((card) => card.activity?.status !== 'running');
}

/** 会话日志里本插件的报告载荷，按落盘顺序。 */
export function reportsIn(events: readonly SessionEvent[]): readonly SubagentReportPayload[] {
  return events.flatMap((event) => {
    const payload = subagentReportPayloadOf(event);
    return payload === undefined ? [] : [payload];
  });
}
