/**
 * **本插件写进会话日志的事件：名字、模型判定与展示判定都在写入时定死。**
 *
 * 事件名走平台命名空间 `plugin.<pluginKey>.<名字>`（`pluginEventType`），不再用
 * `topos.external-agent.*`。模型判定（`modelProjection`）与展示判定（`uiPresentation`）
 * 在追加时内联封存：
 *
 *  - 模型读到什么由封存的 `operation` 决定，不再向进程全局登记投影器（那份登记一经
 *    注册永不注销，换代与停用后仍在生效）；
 *  - 界面重放什么由封存的 `agent-events` 决定，core 原样展开，宿主不再回调本插件的
 *    在线投影器；终端用同一条记录里的标准等价呈现（`portable`）。
 *
 * 过程帧不在这里：它们经平台的呈现端口落成本插件命名空间的 `presentation` 事件
 * （`node/session-presentation.ts`），永不进模型。
 */
import type { ExtensionEvent, SessionEvent } from '@topos/core';
import {
  uiPresentationOf,
  type AgentEvent,
  type ModelProjectionV1,
  type UiPresentationV1,
} from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import { externalMessageEvent, type ExternalSpeaker } from './conversation-message.js';
import { externalFileMessage } from './file-message.js';

export const EXTERNAL_AGENT_PLUGIN_ID = '@topos/plugin-external-agent';
/** 外部 Agent 在对话里发出的一条消息（模型可见）。 */
export const EXTERNAL_MESSAGE_EVENT = pluginEventType(EXTERNAL_AGENT_PLUGIN_ID, 'message');
/** 外部任务一轮的结论，投进派活方的对话（模型可见）。 */
export const EXTERNAL_RESULT_EVENT = pluginEventType(EXTERNAL_AGENT_PLUGIN_ID, 'result');
/** 平台经呈现端口代本插件落盘的过程帧（永不进模型）。 */
export const EXTERNAL_PRESENTATION_EVENT = pluginEventType(
  EXTERNAL_AGENT_PLUGIN_ID,
  'presentation',
);

/** 恢复期补齐文件后的标记：只给本插件回读，封存为不进模型、不上屏。 */
export const EXTERNAL_FILES_RESTORED_EVENT = pluginEventType(
  EXTERNAL_AGENT_PLUGIN_ID,
  'files-restored',
);

/** 结论以一条 user 消息进模型；正文缺席时是空串而不是省略，与旧投影器逐字节一致。 */
export function externalModelProjection(text: unknown): ModelProjectionV1 {
  return {
    version: 1,
    kind: 'operation',
    operation: {
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: typeof text === 'string' ? text : '' }],
    },
  };
}

function answerOf(messageId: string, text: string): readonly AgentEvent[] {
  return [
    { type: 'message.delta', messageId, channel: 'answer', text },
    { type: 'message.end', messageId, channel: 'answer' },
  ];
}

function stringField(payload: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const value = payload[key];
  return typeof value === 'string' ? value : undefined;
}

/** 发言者：名字之外带上品牌种子；旧事件没有种子时只带名字，平台退回终端图标。 */
function speakerOf(name: string, product: string | undefined): ExternalSpeaker {
  return product === undefined || product === '' ? { name } : { name, product };
}

/** 一条已发布消息的完整事件（载荷 + 两份封存判定）。 */
export function externalMessageSessionEvent(
  payload: Readonly<Record<string, unknown>> & {
    readonly key: string;
    readonly text: string;
    readonly author: string;
    readonly instructionId?: string;
  },
  at: number,
): ExtensionEvent {
  const frame = externalMessageEvent(
    payload.key,
    speakerOf(payload.author, stringField(payload, 'product')),
    payload.text,
    true,
    true,
  );
  return {
    type: 'extension',
    extType: EXTERNAL_MESSAGE_EVENT,
    at,
    payload,
    modelProjection: externalModelProjection(payload.text),
    uiPresentation: {
      version: 1,
      kind: 'agent-events',
      events: [frame],
      ...(payload.instructionId === undefined ? {} : { runId: payload.instructionId }),
      portable: answerOf(payload.key, payload.text),
    },
  };
}

/**
 * 结论事件的展示判定：只有「对话里直接调度」那一路要在界面上画成具名回复。
 * 过程已经逐帧呈现过的（`presentationRecorded`）封存 `none`，其余一律不封存——重放
 * 退回通用提示，与此前在线投影器答不出时的行为相同。
 */
function resultPresentation(
  entry: Readonly<Record<string, unknown>>,
): UiPresentationV1 | undefined {
  if (entry.delivery !== 'conversation') {
    return undefined;
  }
  if (entry.presentationRecorded === true) {
    return { version: 1, kind: 'none' };
  }
  const text = stringField(entry, 'bodyText') ?? stringField(entry, 'displayText');
  if (text === undefined) {
    return undefined;
  }
  const instructionId = stringField(entry, 'instructionId');
  const messageId = `${stringField(entry, 'taskId') ?? 'task'}:${instructionId ?? 'result'}:result`;
  const frame = externalMessageEvent(
    messageId,
    speakerOf(stringField(entry, 'agentName') ?? '外部 Agent', stringField(entry, 'agentProduct')),
    externalFileMessage(text),
    true,
    true,
    stringField(entry, 'status'),
  );
  const display = stringField(entry, 'displayText');
  return {
    version: 1,
    kind: 'agent-events',
    events: [frame],
    ...(instructionId === undefined ? {} : { runId: instructionId }),
    ...(display === undefined ? {} : { portable: answerOf(messageId, display) }),
  };
}

/** 收件箱里的一条结论落进会话时的完整事件。 */
export function externalResultSessionEvent(
  entry: Readonly<Record<string, unknown>>,
  at: number,
): ExtensionEvent {
  const ui = resultPresentation(entry);
  return {
    type: 'extension',
    extType: EXTERNAL_RESULT_EVENT,
    at,
    payload: entry,
    modelProjection: externalModelProjection(entry.text),
    ...(ui === undefined ? {} : { uiPresentation: ui }),
  };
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
