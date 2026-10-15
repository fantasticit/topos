/**
 * 用例读成员帧的唯一入口：父运行出口上收到的是 `$unknown` 逃生舱帧，这里按产线读端
 * （`memberFramePayloadOf`）取出载荷，`type` 是命名空间类型。
 */
import type { AgentEvent } from '@topos/core/protocol';

import { memberFramePayloadOf } from '@/protocol/member-frames';

export type MemberFramePayload = { readonly type: string } & Readonly<Record<string, unknown>>;

export function memberFramesOf(events: readonly AgentEvent[]): readonly MemberFramePayload[] {
  return events.flatMap((event) => {
    const payload = memberFramePayloadOf(
      event as unknown as { readonly type: string } & Readonly<Record<string, unknown>>,
    );
    return payload === undefined ? [] : [payload];
  });
}
