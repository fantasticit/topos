/**
 * **本插件在会话日志里的事件名与回读。**
 *
 * 事件名走平台命名空间 `plugin.<pluginKey>.<名字>`（`pluginEventType`）。过程帧经平台的呈现端口
 * 落成本插件命名空间的 `presentation` 事件（`node/session-presentation.ts`），永不进模型；这里只
 * 负责把它们读回来（脚注卡恢复用）。
 */
import type { SessionEvent } from '@topos/core';
import { uiPresentationOf, type AgentEvent } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

export const EXTERNAL_AGENT_PLUGIN_ID = '@topos/plugin-local-engines';
/** 平台经呈现端口代本插件落盘的过程帧（永不进模型）。 */
export const EXTERNAL_PRESENTATION_EVENT = pluginEventType(
  EXTERNAL_AGENT_PLUGIN_ID,
  'presentation',
);

function stringField(payload: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const value = payload[key];
  return typeof value === 'string' ? value : undefined;
}

/** 本插件经呈现端口落盘的一帧，连同它属于哪个任务、哪一轮。 */
export interface ExternalPresentedFrame {
  readonly taskId: string | undefined;
  readonly instructionId: string | undefined;
  readonly event: AgentEvent;
}

/** 回读自己的呈现记录：类型对、封存判定可读、恰好一帧才算。 */
export function externalPresentedFrameOf(value: SessionEvent): ExternalPresentedFrame | undefined {
  if (value.type !== 'extension' || value.extType !== EXTERNAL_PRESENTATION_EVENT) {
    return undefined;
  }
  const sealed = uiPresentationOf(value.uiPresentation);
  if (sealed?.kind !== 'agent-events' || sealed.events.length !== 1) {
    return undefined;
  }
  return {
    taskId: stringField(value.payload, 'taskId'),
    instructionId: stringField(value.payload, 'instructionId'),
    event: sealed.events[0]!,
  };
}

/** 一段日志里本插件呈现过的全部帧（按日志顺序）。 */
export function externalPresentedFrames(
  records: readonly { readonly value: SessionEvent }[],
): readonly ExternalPresentedFrame[] {
  return records.flatMap(({ value }) => {
    const frame = externalPresentedFrameOf(value);
    return frame === undefined ? [] : [frame];
  });
}
