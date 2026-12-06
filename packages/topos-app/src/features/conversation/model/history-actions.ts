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
  /** 提问的提交时刻；与转录用户行的 `at` 是同一个值（宿主写帧与写日志共用）。 */
  at?: number;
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

/**
 * 转录里这一行对应历史里的哪一条；事务始终使用宿主返回的锚点和版本。
 *
 * 先按**提交时刻 + 正文**对：用户行与历史提问带着同一个 `at`，唯一对上就是它，展示与
 * 历史条数不一致（运行中刚落的一行、插入的外部发言）也不影响。对不上（旧日志没有时刻、
 * 正文改过、同一时刻多条）才退回整份逐条核对，那时任何增删都拒绝，不猜。
 */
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
  const target = rows.findIndex((row) => row.id === rowId);
  if (
    target < 0 ||
    !owned(rows[target]!) ||
    (role === 'user') !== (rows[target]!.role === 'user')
  ) {
    return undefined;
  }
  const asked = rows.slice(0, target + 1).filter((row) => row.role === 'user' && owned(row));
  const questions = history.messages.filter((message) => message.role === 'user');
  const question =
    questionByTime(asked.at(-1), questions) ??
    questionByPosition(
      rows.filter((row) => row.role === 'user' && owned(row)),
      questions,
      asked.length - 1,
    );
  if (question === undefined || role === 'user') {
    return question;
  }
  const next =
    questions.find((message) => message.anchor.seq > question.anchor.seq)?.anchor.seq ?? Infinity;
  return history.messages.find(
    (message) =>
      message.role === 'assistant' &&
      message.anchor.seq > question.anchor.seq &&
      message.anchor.seq < next,
  );
}

const shownTextOf = (row: GuiRow) => row.text ?? row.preview ?? '';

function questionByTime(
  row: GuiRow | undefined,
  questions: readonly HistoryMessage[],
): HistoryMessage | undefined {
  if (row?.at === undefined) {
    return undefined;
  }
  const matches = questions.filter(
    (message) => message.at === row.at && message.text === shownTextOf(row),
  );
  return matches.length === 1 ? matches[0] : undefined;
}

/** 没有时刻可对时：整份展示投影与历史逐条相等，才按序号对应。 */
function questionByPosition(
  shown: readonly GuiRow[],
  questions: readonly HistoryMessage[],
  index: number,
): HistoryMessage | undefined {
  if (
    shown.length !== questions.length ||
    shown.some((row, position) => shownTextOf(row) !== questions[position]?.text)
  ) {
    return undefined;
  }
  return questions[index];
}

const historyReads = new WeakMap<readonly GuiRow[], Promise<HistoryRead>>();

/**
 * 读这条任务的历史。**同一份转录（行数组身份不变）只读一次**：从前每点一次菜单都要等一次
 * 宿主往返，而转录没变时历史也没变。转录一换（新帧、回退后的快照）就重读；读失败不留缓存。
 */
export function readHistoryFor(
  call: TaskCall,
  ref: TaskRef,
  rows: readonly GuiRow[],
): Promise<HistoryRead> {
  const cached = historyReads.get(rows);
  if (cached !== undefined) {
    return cached;
  }
  const read = (call('task.history.read', { ...ref }) as Promise<HistoryRead>).catch(
    (error: unknown) => {
      historyReads.delete(rows);
      throw error;
    },
  );
  historyReads.set(rows, read);
  return read;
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
