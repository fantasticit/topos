import type { GuiRow } from './transcript/transcript-types.js';
export interface TaskRef {
  workspaceId: string;
  sessionId: string;
}
export interface MessageAnchor {
  seq: number;
  historyRevision: number;
  messageId: string;
}
export interface HistoryMessage {
  role: string;
  text: string;
  anchor: MessageAnchor;
  attachments?: unknown[];
}
export interface HistoryRead {
  historyRevision: number;
  messages: HistoryMessage[];
}
export interface HistoryPreview {
  previewId: string;
  historyRevision: number;
  removedSeqs: number[];
  filesCapability: string;
  draft?: { text: string; attachments: unknown[] };
}
export type HistoryOperation = 'edit-last' | 'delete-message' | 'fork' | 'rewind';
export interface HistoryResult {
  operationId: string;
  status: string;
  historyRevision: number;
  newRef?: TaskRef;
  draft?: { text: string; attachments: unknown[] };
}
export type TaskCall = (method: string, params?: Record<string, unknown>) => Promise<unknown>;

/** 位置只用于核对整份展示投影；事务始终使用宿主返回的锚点和版本。 */
export function historyMessageFor(
  rows: readonly GuiRow[],
  history: HistoryRead,
  rowId: string,
  role: 'user' | 'assistant',
): HistoryMessage | undefined {
  const foreignRuns = new Set(
    rows.filter((row) => row.speaker !== undefined).map((row) => row.runId),
  );
  const owned = (row: GuiRow) =>
    row.speaker === undefined && (row.runId === undefined || !foreignRuns.has(row.runId));
  const shown = rows.filter((row) => row.role === 'user' && owned(row));
  const questions = history.messages.filter((message) => message.role === 'user');
  if (
    shown.length !== questions.length ||
    shown.some((row, index) => (row.text ?? row.preview ?? '') !== questions[index]?.text)
  ) {
    return undefined;
  }
  const target = rows.findIndex((row) => row.id === rowId);
  if (
    target < 0 ||
    !owned(rows[target]!) ||
    (role === 'user') !== (rows[target]!.role === 'user')
  ) {
    return undefined;
  }
  const questionIndex =
    rows.slice(0, target + 1).filter((row) => row.role === 'user' && owned(row)).length - 1;
  const question = questions[questionIndex];
  if (question === undefined) {
    return undefined;
  }
  if (role === 'user') {
    return question;
  }
  const next = questions[questionIndex + 1]?.anchor.seq ?? Infinity;
  return history.messages.find(
    (message) =>
      message.role === 'assistant' &&
      message.anchor.seq > question.anchor.seq &&
      message.anchor.seq < next,
  );
}

/** 一次历史提交与一次独立重发分开记账，重发失败不再执行历史事务。 */
export async function commitHistory(
  call: TaskCall,
  ref: TaskRef,
  preview: HistoryPreview,
  requestId: string,
  replacementText?: string,
): Promise<HistoryResult> {
  return (await call('task.history.commit', {
    ...ref,
    previewId: preview.previewId,
    requestId,
    expectedRevision: preview.historyRevision,
    ...(replacementText === undefined ? {} : { replacementText }),
  })) as HistoryResult;
}

/** 检索命中定位到当前可见轮次；历史已修订时不按旧数组位置跳转。 */
export function historyRowForAnchor(
  rows: readonly GuiRow[],
  history: HistoryRead,
  anchor: MessageAnchor,
): string | undefined {
  const message = history.messages.find(
    (item) => item.anchor.seq === anchor.seq && item.anchor.messageId === anchor.messageId,
  );
  if (!message) {
    return undefined;
  }
  let canonical = message;
  if (message.role === 'assistant') {
    const question = [...history.messages]
      .reverse()
      .find((item) => item.role === 'user' && item.anchor.seq < message.anchor.seq);
    if (!question) {
      return undefined;
    }
    canonical =
      history.messages.find(
        (item) =>
          item.role === 'assistant' &&
          item.anchor.seq > question.anchor.seq &&
          item.anchor.seq <= message.anchor.seq,
      ) ?? message;
  }
  return rows.find(
    (row) =>
      historyMessageFor(rows, history, row.id, message.role === 'user' ? 'user' : 'assistant')
        ?.anchor.seq === canonical.anchor.seq,
  )?.id;
}
