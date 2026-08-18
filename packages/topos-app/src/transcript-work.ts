/**
 * 工作项 → 任务行的投影。**从 `transcript-model.ts` 分出来**：那份文件到了有效行上限，
 * 而工作项自成一块（增量、基线、焦点三种帧）。
 */
import { asObjects, upsertNamed } from './transcript-rows.js';
import type { GuiRow, TranscriptState } from './transcript-model.js';

/**
 * 基线帧（`reset`）要**换掉内容，不是换掉位置**。
 *
 * 每次运行都新建一个发布器（`publishingWorkStore`），那一轮第一次读写工作项就会发一帧
 * 基线——它带的是**跨会话的全部工作项**，不是"这一轮新增的"。此前的做法是把所有任务行
 * 删掉再重新追加，于是第一轮创建的那份清单每开一轮就跳到最新一轮的末尾：用户看到的是
 * 「上一轮的任务列表又出现在这一轮」。
 *
 * 正确的语义是：不在新集合里的项消失（那才是"忘掉你手里的"），仍在的项**留在原位**，
 * 内容由随后的 `added` 逐条 upsert 更新，真正新出现的项才追加到末尾。
 */
function resetRows(rows: readonly GuiRow[], event: Record<string, unknown>): GuiRow[] {
  const keep = new Set(
    asObjects(event.added)
      .map((item) => (typeof item.id === 'string' ? `task-${item.id}` : ''))
      .filter((id) => id !== ''),
  );
  return rows.filter((row) => row.kind !== 'task' || keep.has(row.id));
}

export function applyWorkDelta(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<number>,
  event: Record<string, unknown>,
): TranscriptState {
  let rows = event.reset === true ? resetRows(state.rows, event) : [...state.rows];
  for (const item of asObjects(event.added)) {
    rows = upsertNamed(rows, taskRowOf(item, seq));
  }
  for (const item of asObjects(event.changed)) {
    rows = upsertNamed(rows, taskRowOf(item, seq));
  }
  const removed = new Set(
    (Array.isArray(event.removed) ? event.removed : []).filter(
      (id): id is string => typeof id === 'string',
    ),
  );
  if (removed.size > 0) {
    rows = rows.filter((row) => row.kind !== 'task' || !removed.has(row.id.slice('task-'.length)));
  }
  return { rows, lastSeq: seq, seen };
}

export function applyWorkFocus(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<number>,
  event: Record<string, unknown>,
): TranscriptState {
  const focusId = typeof event.id === 'string' ? event.id : '';
  const rows = state.rows
    .filter((row) => row.kind !== 'workflow')
    .map((row) => {
      if (row.kind !== 'task') {
        return row;
      }
      return {
        ...row,
        focused: focusId !== '' && row.id === `task-${focusId}`,
      };
    });
  return { rows, lastSeq: seq, seen };
}

function taskRowOf(item: Record<string, unknown>, seq: number): GuiRow | undefined {
  if (typeof item.id !== 'string' || typeof item.title !== 'string') {
    return undefined;
  }
  const status = typeof item.status === 'string' ? item.status : undefined;
  const done = status === 'done' || status === 'failed' || status === 'cancelled';
  const blocked = typeof item.blocked === 'object' && item.blocked !== null ? item.blocked : {};
  const blockedKind = (blocked as { kind?: unknown }).kind;
  return {
    id: `task-${item.id}`,
    kind: 'task',
    seq,
    frozen: done,
    preview: item.title,
    ...(typeof item.detail === 'string' ? { text: item.detail } : {}),
    ...(status === undefined ? {} : { status }),
    // 协议已经把这三样发过来了，投影里丢掉它们，界面就再也拿不回来。
    ...(typeof item.assignee === 'string' ? { assignee: item.assignee } : {}),
    ...(typeof item.parentId === 'string' ? { parentId: item.parentId } : {}),
    ...(typeof blockedKind === 'string' ? { blockedKind } : {}),
  };
}
