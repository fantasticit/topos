import type { GuiRow, TranscriptState } from './transcript-types.js';
import { upsertNamed } from './transcript-rows.js';

/** 身份来自扩展事件的明确字段，普通模型正文不参与身份判断。 */
export function applyExternalMessage(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<string>,
  payload: Record<string, unknown>,
  runId?: string,
): TranscriptState | undefined {
  if (
    typeof payload.messageId !== 'string' ||
    typeof payload.agent !== 'string' ||
    typeof payload.text !== 'string'
  ) {
    return undefined;
  }
  const id = `${runId ?? ''}:external:${payload.messageId}`;
  const previous = state.rows.find((row) => row.id === id);
  if (previous?.frozen && payload.replace !== true) {
    return { ...state, lastSeq: seq, seen };
  }
  const row: GuiRow = {
    id,
    kind: payload.channel === 'thinking' ? 'think' : 'text',
    role: 'assistant',
    seq,
    speaker: payload.agent,
    text: payload.replace === true ? payload.text : (previous?.text ?? '') + payload.text,
    frozen: payload.done === true,
    ...(typeof payload.status === 'string' ? { status: payload.status } : {}),
  };
  return { rows: upsertNamed(state.rows, row, runId), lastSeq: seq, seen };
}
