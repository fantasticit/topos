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

/** 只恢复宿主在失败回执中指明的那条用户指令。 */
export function failedInputOf(
  rows: readonly GuiRow[],
  frameId: string | undefined,
  failedInputText?: string,
): string | undefined {
  if (frameId === undefined) {
    return undefined;
  }
  const input = rows.find((row) => row.role === 'user' && row.runId === frameId);
  const text = input === undefined ? undefined : (failedInputText ?? input.text ?? input.preview);
  return text?.trim() ? text : undefined;
}

export {
  IDLE_INPUT_HISTORY,
  stepInputHistory,
  type InputHistoryCursor,
} from '@topos/ui/shared/lib/input-history.js';
