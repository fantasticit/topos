/**
 * **带署名的流式正文 → 转录行**（design §23.15 v2 修订·偏差 1）。
 *
 * 插件命名空间实时帧载荷里的 `speech`（core `speechOf`）由平台的通用轮次组件画：同一 owner 的同一
 * 消息标识按帧追加，`replace` 整段替换，`done` 之后不再追加。发言者的名字、产品种子、挂名与目录
 * 只来自这一格，**owner 由平台从帧类型解析**——不同 owner 的同一消息标识落在不同的行上。
 */
import type { ExtensionSpeech } from '@topos/core/protocol';

import type { GuiRow, TranscriptState } from './transcript-types.js';
import { upsertNamed } from './transcript-rows.js';

export function applySpeech(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<string>,
  input: {
    readonly speech: ExtensionSpeech;
    readonly ownerKey: string;
    readonly runId: string | undefined;
  },
): TranscriptState {
  const { speech, runId } = input;
  const id = `${runId ?? ''}:speech:${input.ownerKey}:${speech.messageId}`;
  const previous = state.rows.find((row) => row.id === id);
  if (previous?.frozen && speech.replace !== true) {
    return { ...state, lastSeq: seq, seen };
  }
  const { speaker } = speech;
  const row: GuiRow = {
    id,
    kind: speech.channel === 'thinking' ? 'think' : 'text',
    role: 'assistant',
    seq,
    speaker: speaker.name,
    ...(speaker.product === undefined ? {} : { speakerProduct: speaker.product }),
    ...(speaker.label === undefined ? {} : { speakerLabel: speaker.label }),
    ...(speaker.where === undefined ? {} : { speakerWhere: speaker.where }),
    text: speech.replace === true ? speech.text : (previous?.text ?? '') + speech.text,
    frozen: speech.done === true,
    ...(speech.status === undefined ? {} : { status: speech.status }),
  };
  return { rows: upsertNamed(state.rows, row, runId), lastSeq: seq, seen };
}
