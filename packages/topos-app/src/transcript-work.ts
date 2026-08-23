/**
 * 工作项 → 任务行的投影。**从 `transcript-model.ts` 分出来**：那份文件到了有效行上限，
 * 而工作项自成一块（增量、基线、焦点三种帧）。
 */
import { asObjects, upsertNamed } from './transcript-rows.js';
import type { GuiRow, TranscriptState } from './transcript-model.js';

/**
 * 基线帧（`reset`）是**对齐**，不是"这一轮发生的事"。
 *
 * 每次运行都新建一个发布器（`publishingWorkStore`），那一轮第一次读写工作项就会发一帧
 * 基线——它说的是「这一轮开始前树上是什么样」（`composition/work-publish.ts`），内容是
 * 本会话流碰过的**全部**项，外加所有工作区作用域的项（跨会话可见）。
 *
 * 于是它有两条纪律：
 *
 *  1. **不在新集合里的项消失**——那才是"忘掉你手里的"，是基线唯一说得出而增量说不出
 *     的那句话；
 *  2. **没见过的项不建行**。工作项树是**状态**，本来就跨轮次、跨会话存在；把它画进
 *     流水，用户看到的就是「新的对话里展示着别处没做完的任务」（实测原话）。这一轮
 *     真正新增的项一定以 `added` 增量到达，一条不漏。
 *
 * 仍在的项**留在原位**，内容由 `added` 逐条对齐更新。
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
  seen: ReadonlySet<string>,
  event: Record<string, unknown>,
  runId?: string,
): TranscriptState {
  const aligning = event.reset === true;
  let rows = aligning ? resetRows(state.rows, event) : [...state.rows];
  for (const item of asObjects(event.added)) {
    const row = taskRowOf(item, seq);
    if (aligning && !rows.some((existing) => existing.id === row?.id)) {
      continue;
    }
    rows = upsertNamed(rows, row, runId);
  }
  for (const item of asObjects(event.changed)) {
    rows = upsertNamed(rows, taskRowOf(item, seq), runId);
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
  seen: ReadonlySet<string>,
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
