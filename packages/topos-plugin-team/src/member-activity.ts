/**
 * **成员过程条目的内部帧**（执行导轨 B1）：成员执行体把运行时交回的过程条目经同一个帧出口交给
 * 成员卡那一层（`withMemberCards`），由它并进卡、**不往下传**——这一帧不上线、不进团长的对话流。
 *
 * 与那四类成员帧分开：它们是线上契约（界面与回放都认），这一帧只是本插件进程内两层之间的交接。
 */
import {
  UNKNOWN_EVENT_TYPE,
  unknownAgentEvent,
  type UnknownAgentEvent,
} from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import type { MemberRuntimeActivityEntry } from './member-runtimes.js';

export const MEMBER_ACTIVITY_FRAME = pluginEventType('@topos/plugin-team', 'member-activity');

export interface MemberActivityFrame {
  readonly member: string;
  readonly workItemId: string;
  readonly entry: MemberRuntimeActivityEntry;
}

export function memberActivityFrameOf(frame: MemberActivityFrame): UnknownAgentEvent {
  return unknownAgentEvent(MEMBER_ACTIVITY_FRAME, { type: MEMBER_ACTIVITY_FRAME, ...frame });
}

/** 是这一帧就交出载荷，否则 `undefined`。 */
export function memberActivityFramePayloadOf(event: {
  readonly type: string;
}): MemberActivityFrame | undefined {
  const raw = event as { type: string; unknownType?: unknown; payload?: unknown };
  if (raw.type !== UNKNOWN_EVENT_TYPE || raw.unknownType !== MEMBER_ACTIVITY_FRAME) {
    return undefined;
  }
  const payload = raw.payload as Partial<MemberActivityFrame> | null | undefined;
  if (
    typeof payload?.member !== 'string' ||
    typeof payload.workItemId !== 'string' ||
    typeof payload.entry !== 'object' ||
    payload.entry === null
  ) {
    return undefined;
  }
  return { member: payload.member, workItemId: payload.workItemId, entry: payload.entry };
}
