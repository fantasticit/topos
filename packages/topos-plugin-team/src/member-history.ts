/**
 * **成员收尾时封存的历史卡**（C8-6，照子代理报告历史卡的先例）。
 *
 * 实时阶段一位成员只有一张实时卡实例（本插件的界面画，不进会话日志）。它收尾（完成、失败、被叫停）
 * 时，本插件往团长会话日志追加一条扩展事件，在写入时封存一张描述符卡：抬头与实时卡同一套（同键，
 * 回放时平台按 (owner, key) 让它替换同键的实时卡、只留一张），正文是失败原因、执行导轨（`steps`
 * 块：段落、工具帧、状态句）与结论。回放只读封存的字节——本插件撤销、换代或根本不在这台宿主上，
 * 照样还原；不登记在线投影器。
 *
 * 封存有上限：步骤至多 {@link DISPLAY_STEPS_LIMIT} 步（更早的截掉并在块上记 `omitted`）、每段正文与
 * 结论至多 {@link SEALED_TEXT_LIMIT} 字（截了就在末尾注明）。
 */
import type { ExtensionDisplay, ExtensionEvent } from '@topos/core';
import { DISPLAY_STEPS_LIMIT, type DisplayStep } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import { memberCardDisplayOf } from './member-card-store.js';
import type { MemberCardPayload } from './protocol/member-cards.js';

/** 历史卡事件的线上类型。 */
export const MEMBER_HISTORY_EVENT = pluginEventType('@topos/plugin-team', 'member-history');

/** 与界面描述符的单段正文同一档上限。 */
const SEALED_TEXT_LIMIT = 4_000;

const SEALED_AWAY: ReadonlySet<string> = new Set(['instance', 'activity', 'blocks']);

function clipped(text: string, note: string): string {
  return text.length <= SEALED_TEXT_LIMIT
    ? text
    : `${text.slice(0, SEALED_TEXT_LIMIT - note.length - 2)}\n\n${note}`;
}

function stepsOf(card: MemberCardPayload): { steps: DisplayStep[]; omitted: number } {
  const all: DisplayStep[] = (card.trail ?? []).map((entry) => {
    if (entry.kind === 'text') {
      const text = clipped(entry.text, '（这一段过长，已截断。）');
      return entry.thinking === true
        ? { kind: 'text', text, thinking: true }
        : { kind: 'text', text };
    }
    if (entry.kind === 'status') {
      return { kind: 'status', text: clipped(entry.text, '（已截断。）'), level: entry.level };
    }
    return { kind: 'tool', id: entry.id, frames: entry.frames };
  });
  const kept = all.slice(-DISPLAY_STEPS_LIMIT);
  return { steps: kept, omitted: (card.trailOmitted ?? 0) + all.length - kept.length };
}

/** 收尾那一刻的历史卡（封存描述符）。 */
export function memberHistoryDisplayOf(card: MemberCardPayload): ExtensionDisplay {
  const live = memberCardDisplayOf(card);
  const { steps, omitted } = stepsOf(card);
  const reason = card.reason === undefined || card.reason === '' ? [] : [card.reason];
  const conclusion =
    card.task.trim() !== '' && card.task.trim() !== (card.workTitle ?? '').trim()
      ? [clipped(card.task, '（以上为节选，完整结论见团队黑板。）')]
      : [];
  const blocks: NonNullable<ExtensionDisplay['blocks']> = [
    ...reason.map((text) => ({ kind: 'text' as const, text, format: 'callout' as const })),
    ...(steps.length === 0
      ? []
      : [{ kind: 'steps' as const, steps, ...(omitted === 0 ? {} : { omitted }) }]),
    ...conclusion.map((text) => ({ kind: 'text' as const, text, format: 'markdown' as const })),
  ];
  // 抬头与实时卡同一套；不带实例（封存描述符不许带）、不带活动摘要（历史卡不进活动面板）。
  const head = Object.fromEntries(
    Object.entries(live).filter(([key]) => !SEALED_AWAY.has(key)),
  ) as ExtensionDisplay;
  // 卡面表面与实时卡同一套：同一张成员卡运行中与收尾后回放外观一致。
  return {
    ...head,
    surface: 'card',
    initiallyExpanded: true,
    ...(blocks.length === 0 ? {} : { blocks }),
  };
}

/** 往团长会话日志追加的那一条：不进模型（结论另由黑板交给团长），展示判定封存描述符。 */
export function memberHistoryEventOf(card: MemberCardPayload, at = Date.now()): ExtensionEvent {
  return {
    type: 'extension',
    extType: MEMBER_HISTORY_EVENT,
    at,
    payload: { member: card.member, workItemId: card.workItemId, status: card.status },
    modelProjection: { version: 1, kind: 'none' },
    uiPresentation: { version: 1, kind: 'descriptor', descriptor: memberHistoryDisplayOf(card) },
  };
}
