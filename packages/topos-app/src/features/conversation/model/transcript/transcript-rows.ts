/**
 * 转录行的两个共享小工具。**从 `transcript-model.ts` 分出来**：那份文件到了有效行
 * 上限，而这两个函数与"哪一类事件投影成什么行"无关——它们只是按标识合并与取数组。
 */
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

/**
 * 新建一行，**插在它自己那一轮最后一行的后面**，不是转录末尾。
 *
 * 上一轮派出去的成员 / 作业比团长活得久，它们的帧必然在下一轮开始之后才到（帧序实测
 * 见 `test/turn-isolation.test.tsx`）。按末尾追加的话，`groupTurns` 是按位置分块的，
 * 那几行就整块落进**新的那一块**——用户看到的正是「新的轮次里展示着上一轮没完成的
 * 任务、成员」。归属由**帧自带的运行标识**决定，不由"此刻是哪一轮"决定。
 *
 * 那一轮一行都还没有（或帧根本不带运行标识）时追加到末尾：那时没有更好的落点，
 * 而末尾至少是时序上正确的位置。
 */
export function insertRow(rows: readonly GuiRow[], row: GuiRow, runId?: string): GuiRow[] {
  const copy = [...rows];
  if (runId === undefined) {
    copy.push(row);
    return copy;
  }
  copy.splice(afterLastOf(copy, runId), 0, { ...row, runId });
  return copy;
}

function afterLastOf(rows: readonly GuiRow[], runId: string): number {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (rows[index]?.runId === runId) {
      return index + 1;
    }
  }
  return rows.length;
}

/**
 * 按标识合并。**已经有的行只改内容，不挪位置、不改归属**——它属于建它的那一轮，
 * 后来的帧（状态、报告、基线对齐）说的是同一件事的新进展，不是新的一件事。
 */
export function upsertNamed(
  rows: readonly GuiRow[],
  next: GuiRow | undefined,
  runId?: string,
): GuiRow[] {
  if (next === undefined) {
    return [...rows];
  }
  const index = rows.findIndex((row) => row.id === next.id);
  if (index === -1) {
    return insertRow(rows, next, runId);
  }
  const copy = [...rows];
  copy[index] = { ...copy[index], ...next };
  return copy;
}

export function asObjects(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (item): item is Record<string, unknown> => typeof item === 'object' && item !== null,
  );
}
