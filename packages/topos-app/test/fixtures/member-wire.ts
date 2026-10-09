/**
 * 过渡期用例夹具：把用例里可读的成员帧字面量（`type: 'member.started'` 一类）按产线线上形状
 * 包成团队插件命名空间下的逃生舱帧（硬切 C6-1）。C6-6 改为 owner 键控描述符后随用例一起删。
 */
import {
  MEMBER_PROGRESS_FRAME,
  MEMBER_REPORT_FRAME,
  MEMBER_STARTED_FRAME,
  MEMBER_STATUS_FRAME,
} from '@topos/plugin-team/browser';

const WIRE_TYPES: Readonly<Record<string, string>> = {
  'member.started': MEMBER_STARTED_FRAME,
  'member.status': MEMBER_STATUS_FRAME,
  'member.report': MEMBER_REPORT_FRAME,
  'member.progress': MEMBER_PROGRESS_FRAME,
};

/** 成员帧字面量 → 线上逃生舱帧；别的帧原样返回。 */
export function memberWire<T extends object>(event: T): T {
  const type = (event as { readonly type?: unknown }).type;
  const wire = typeof type === 'string' ? WIRE_TYPES[type] : undefined;
  if (wire === undefined) {
    return event;
  }
  return { type: '$unknown', unknownType: wire, payload: { ...event, type: wire } } as never;
}

/**
 * 同上，但给的是**线上原形**（`{ type: <命名空间类型>, ...载荷 }`）：走真实解码那条路
 * （`live-state` 的 `parseServerFrame`）的用例用它，解码器会自己收进逃生舱。
 */
export function memberOnWire<T extends object>(event: T): T {
  const type = (event as { readonly type?: unknown }).type;
  const wire = typeof type === 'string' ? WIRE_TYPES[type] : undefined;
  return wire === undefined ? event : ({ ...event, type: wire } as never);
}
