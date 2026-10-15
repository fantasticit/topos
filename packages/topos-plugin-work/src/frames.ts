/**
 * 工作项帧上线的**唯一出口**：把一份线上载荷（`./wire`）装进内核的扩展帧。
 *
 * 内核不认识工作项的任何事件（硬切 C4），它们一律经逃生舱 `$unknown` 原样转发，
 * 载荷里必须再写一次 `type`（见 core `extensionDisplayEvent` 的同一条说明）。
 */
import { unknownAgentEvent, type AgentEvent } from '@topos/core/protocol';

export function workFrame(payload: { readonly type: string }): AgentEvent {
  return unknownAgentEvent(payload.type, payload);
}
