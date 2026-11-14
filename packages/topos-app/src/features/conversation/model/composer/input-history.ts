import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

/**
 * **输入框的历史：上下键翻用户在这条会话里说过的话。**
 *
 * 规格在 `openspec/changes/topos-composer-input-history`。这里只有纯函数；「光标在不在
 * 首行 / 末行」与把结果写进编辑器，由 `ComposerEditor` 负责。
 */

/**
 * 这条会话里用户说过的话，按时间先后。
 *
 * 取的是转录里用户那一行的原文——提交时的序列化文本，结构化引用原样
 * 在里面，写回编辑器时恢复成芯片。空白的不算；连着重复的只留一条（同一句话发两次，
 * 翻历史时按两下才过去是噪音）。
 */
export function inputHistoryOf(rows: readonly GuiRow[]): readonly string[] {
  const history: string[] = [];
  for (const row of rows) {
    if (row.role !== 'user') {
      continue;
    }
    const text = row.text ?? row.preview ?? '';
    if (text.trim() === '' || history.at(-1) === text) {
      continue;
    }
    history.push(text);
  }
  return history;
}

/** 只有最新用户指令与失败结算属于同一轮，才可以恢复。 */
export function settledFailedInputOf(rows: readonly GuiRow[]): string | undefined {
  const input = rows.findLast((row) => row.role === 'user');
  const settlement = rows.findLast((row) => row.runStatus !== undefined);
  if (
    input?.runId === undefined ||
    settlement?.runId !== input.runId ||
    settlement.runStatus !== 'error'
  ) {
    return undefined;
  }
  const text = input.text ?? input.preview;
  return text?.trim() ? text : undefined;
}

/**
 * 浏览到了哪一条。`index` 为 `undefined` 即「没在浏览」；`draft` 是第一次按上键时
 * 输入框里那段还没发出去的话，翻回最新之后原样还给用户。
 */
export interface InputHistoryCursor {
  readonly index: number | undefined;
  readonly draft: string;
}

export const IDLE_INPUT_HISTORY: InputHistoryCursor = { index: undefined, draft: '' };

/**
 * 按一次上 / 下键之后该显示什么。返回 `undefined` 表示**不接管**这次按键——交还给
 * 编辑器照常移动光标（没有历史、已到最早一条、没在浏览时按下）。
 */
export function stepInputHistory(
  history: readonly string[],
  cursor: InputHistoryCursor,
  direction: 'up' | 'down',
  current: string,
): { readonly cursor: InputHistoryCursor; readonly text: string } | undefined {
  if (direction === 'up') {
    const next = cursor.index === undefined ? history.length - 1 : cursor.index - 1;
    if (next < 0) {
      return undefined;
    }
    const draft = cursor.index === undefined ? current : cursor.draft;
    return { cursor: { index: next, draft }, text: history[next] ?? '' };
  }
  if (cursor.index === undefined) {
    return undefined;
  }
  const next = cursor.index + 1;
  if (next >= history.length) {
    return { cursor: IDLE_INPUT_HISTORY, text: cursor.draft };
  }
  return { cursor: { index: next, draft: cursor.draft }, text: history[next] ?? '' };
}
