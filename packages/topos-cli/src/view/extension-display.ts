/**
 * 扩展帧在终端里的通用渲染（G2 / U6，design §23.8）。**CLI 只认通用描述符，不认插件。**
 *
 *  - 任何带呈现描述（`display`）的扩展帧——不限命名空间——打一行 `标题 · 摘要 · 状态`，
 *    描述的 `tone` 为 `warn` 时升为 warn 级；
 *  - 命名空间帧（`plugin.<pluginKey>.<local>`）不带描述时：有 `message` 按 `level` 打一行，
 *    否则静默——那是 owner 的私有通道；
 *  - 其余未知事件维持「收到本端不认识的事件」那一行（由调用方给）。
 *
 *  - 描述里的**说明块**（`text` 块、`format: 'callout'`，一句必须被读到的说明，例如非正常收尾的
 *    原因）接在同一行末尾，并升为 warn 级；其余正文块不进终端（终端只打一行）。
 *
 * 键控替换与吸收工具卡在只追加的终端里不适用：已经打出去的行收不回来，这里每一帧
 * 照实打一行。**只喂活动面板的描述符**（`placement: 'activity'`，U7，design §23.9）不是对话里
 * 发生的一件事，终端没有活动面板，一律静默。
 */
import { parsePluginEventType } from '@topos/plugin-contract';

import type { NoteLevel } from '../render/types.js';

export interface ExtensionNote {
  readonly level: NoteLevel;
  readonly text: string;
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function lineOf(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const line = value.replace(/\s+/gu, ' ').trim();
  return line === '' ? undefined : line;
}

/** 描述里的说明块正文，按出现顺序。 */
function calloutsOf(display: Readonly<Record<string, unknown>>): readonly string[] {
  const blocks = Array.isArray(display.blocks) ? (display.blocks as readonly unknown[]) : [];
  return blocks.flatMap((raw) => {
    const block = recordOf(raw);
    const text =
      block?.kind === 'text' && block.format === 'callout' ? lineOf(block.text) : undefined;
    return text === undefined ? [] : [text];
  });
}

function levelOf(value: unknown): NoteLevel {
  return value === 'warn' || value === 'error' ? value : 'info';
}

/** `undefined` = 静默；`null` = 不归本规则管，调用方走原有兜底。 */
export function extensionNoteOf(
  type: string,
  payload: Readonly<Record<string, unknown>> | undefined,
): ExtensionNote | undefined | null {
  const display = recordOf(payload?.display);
  if (display?.placement === 'activity') {
    return undefined;
  }
  const title = lineOf(display?.title);
  if (display !== undefined && title !== undefined) {
    const callouts = calloutsOf(display);
    const text = [title, lineOf(display.summary), lineOf(display.state), ...callouts]
      .filter((part): part is string => part !== undefined)
      .join(' · ');
    return { level: display.tone === 'warn' || callouts.length > 0 ? 'warn' : 'info', text };
  }
  if (parsePluginEventType(type) === undefined) {
    return null;
  }
  const message = lineOf(payload?.message);
  return message === undefined ? undefined : { level: levelOf(payload?.level), text: message };
}
