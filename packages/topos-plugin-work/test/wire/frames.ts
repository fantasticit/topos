/**
 * 线上帧用例的共用夹具。工作项事件已离开内核的已知事件表（硬切 C4），在线上一律是
 * 插件命名空间下的扩展帧：编码时经逃生舱 `$unknown` 原样写出，解码后再从 `payload` 取回。
 */
import { decodeServerFrame } from '@core/protocol/codec';
import { isUnknownAgentEvent, unknownAgentEvent } from '@core/protocol/events';
import type { EventFrame } from '@core/protocol/frames';
import { PROTOCOL_MAJOR_VERSION } from '@core/protocol/version';

import type { WorkItemView } from '@/wire/view';

export const head = { v: PROTOCOL_MAJOR_VERSION, runId: 'run-1', seq: 1, ts: 1 } as const;

export const line = (raw: Record<string, unknown>): string => JSON.stringify(raw);

export const item = (overrides: Partial<WorkItemView> = {}): WorkItemView => ({
  id: 'w-1',
  title: '把导出改成流式',
  status: 'pending',
  scope: 'session',
  assignee: 'self',
  ...overrides,
});

/** 解码一帧，返回事件**载荷**：扩展帧取逃生舱里原样保留的那个对象。 */
export function eventOf(wire: string): unknown {
  const decoded = decodeServerFrame(wire);
  if (!decoded.ok) {
    throw new Error(`解码失败：${decoded.error.code}`);
  }
  if (decoded.frame.kind !== 'event') {
    throw new Error(`不是事件帧：${decoded.frame.kind}`);
  }
  const event = decoded.frame.event;
  return isUnknownAgentEvent(event) ? event.payload : event;
}

/** 把一份工作项事件载荷装进事件帧（经逃生舱，与运行时发帧同一条路）。 */
export function frameOf(event: { readonly type: string }): EventFrame {
  return { ...head, kind: 'event', event: unknownAgentEvent(event.type, event) };
}
