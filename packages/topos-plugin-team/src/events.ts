/**
 * 成员唤醒团长的那条**会话事件**（硬切 C6-1 起由本插件拥有）。
 *
 * 线上类型走插件命名空间（`plugin.<pluginKey>.member-wakeup`），core 不再认识它：写入时把
 * 模型投影**内联封存**在事件上（`modelProjection: operation`），投影器只做搬运——进模型
 * 上下文的全文（包括那句「结论不在这条通知里，用 `blackboard_read` 按 topic 去取」的包裹
 * 说明）由 `memberWakeupTextOf` 写进 `text` 字段，这里一个字都不拼。凭空拼上去的那一段就是
 * 「模型可见却未被记录」。转录里不出卡（`uiPresentation: none`）：唤醒是给团长的信号。
 *
 * 回放（诊断页 / 轨迹页）由 owner 的 `replayEntry` 产通用 `presented`；owner 停用时平台按
 * 「无封存描述符」降为通用条目，不回查在线插件。
 */
import type { ExtensionDisplay, ExtensionEvent } from '@topos/core/extension';
import type { ReplayEntryContent } from '@topos/core/observability';

import { MEMBER_WAKEUP_EVENT } from './protocol/member-frames.js';
import type { MemberTerminalStatus } from './protocol/member-frames.js';

export { MEMBER_WAKEUP_EVENT };

export interface MemberWakeupPayload extends Readonly<Record<string, unknown>> {
  /** 进模型上下文的全文（包裹说明在内）。 */
  readonly text: string;
  readonly member: string;
  readonly workItemId: string;
  readonly status: MemberTerminalStatus;
}

export type MemberWakeupEvent = Omit<ExtensionEvent, 'extType' | 'payload'> & {
  readonly extType: typeof MEMBER_WAKEUP_EVENT;
  readonly payload: MemberWakeupPayload;
};

export function memberWakeupEventOf(payload: MemberWakeupPayload): MemberWakeupEvent {
  return {
    type: 'extension',
    extType: MEMBER_WAKEUP_EVENT,
    payload,
    modelProjection: {
      version: 1,
      kind: 'operation',
      operation: { kind: 'message', role: 'user', content: [{ kind: 'text', text: payload.text }] },
    },
    uiPresentation: { version: 1, kind: 'none' },
  };
}

/** 与迁出前诊断页「协作通知」那一行同一组词。 */
const WAKEUP_STATUS_LABELS: Readonly<Record<MemberTerminalStatus, string>> = {
  completed: '已交付',
  failed: '未完成',
  interrupted: '已中止',
};

const SUMMARY_LIMIT = 96;

function firstLineOf(text: string): string {
  const line = text.split('\n')[0]?.trim() ?? '';
  return line.length <= SUMMARY_LIMIT ? line : `${line.slice(0, SUMMARY_LIMIT - 1)}…`;
}

export function memberWakeupDisplayOf(payload: MemberWakeupPayload): ExtensionDisplay {
  const line = firstLineOf(payload.text);
  return {
    title: WAKEUP_STATUS_LABELS[payload.status] ?? payload.status,
    tag: '协作通知',
    ...(line === '' ? {} : { summary: line }),
    blocks: [{ kind: 'text', text: payload.text, format: 'plain' }],
  };
}

/** 观察面逐项搬运已落盘的成员通知；不解析正文，也不补造团队状态。 */
export function memberWakeupReplayEntry(event: MemberWakeupEvent): ReplayEntryContent {
  return {
    kind: 'presented',
    eventType: 'extension',
    extType: MEMBER_WAKEUP_EVENT,
    owner: '',
    display: memberWakeupDisplayOf(event.payload),
  };
}
