/**
 * 转录行的两个共享小工具。**从 `transcript-model.ts` 分出来**：那份文件到了有效行
 * 上限，而这两个函数与"哪一类事件投影成什么行"无关——它们只是按标识合并与取数组。
 */
import { type GuiRow } from './transcript-types.js';

/**
 * 新建一行，**插在它自己那一轮最后一行的后面**，不是转录末尾。
 *
 * 上一轮派出去的成员 / 作业比团长活得久，它们的帧必然在下一轮开始之后才到（帧序实测
 * 见 `test/integration/turn-isolation.test.tsx`）。按末尾追加的话，`groupTurns` 是按位置分块的，
 * 那几行就整块落进**新的那一块**——用户看到的正是「新的轮次里展示着上一轮没完成的
 * 任务、成员」。归属由**帧自带的运行标识**决定，不由"此刻是哪一轮"决定。
 *
 * 那一轮一行都还没有（或帧根本不带运行标识）时追加到末尾：那时没有更好的落点，
 * 而末尾至少是时序上正确的位置。
 *
 * ## 用户输入与带署名的新发言按到达顺序追加
 *
 * 归位服务的是**迟到帧**——上一轮的成员帧在下一轮中途到达，要回到自己那一格。
 * 用户消息没有"自己那一格"：它是轮次的**分隔符**，把第二句归位到第一句之后，
 * 等于断言这两句是同一轮的连续内容，而它们之间恰恰隔着一整轮的回答。
 *
 * **实时看不出来**，因为用户消息到达的那一刻它本来就在末尾，两种落点重合。
 * 会话重放里必然现形：`session/replay.ts` 整段重放只发一条 `run.started`，
 * 用户说的每一句都共享同一个 `replay-<sessionId>`；而另一位发言者的回复被
 * `conversation-replay.ts` 换成了各自的 `instructionId`（那是为了两个 Agent 并发时
 * 帧交错落盘仍分得开）。两种标识一交错，每一句新提问都被 `afterLastOf` 拽回上一句
 * 提问的屁股后面——**所有提问挤在最前面，所有回答塞在最后**。
 * 用例：`test/features/conversation/model/transcript/replay-external-order.test.ts`。
 *
 * **仍然打上 `runId`**：`openSegmentAt` 的 `sameRun` 要靠它跨过用户行继续往回找同一轮
 * 的开放段。丢掉归属去换顺序，会让一段话在屏幕上碎成几十行。
 */
export function insertRow(rows: readonly GuiRow[], row: GuiRow, runId?: string): GuiRow[] {
  const copy = [...rows];
  if (runId === undefined) {
    copy.push(row);
    return copy;
  }
  const owned = { ...row, runId };
  // 新发言是对话中的独立消息；运行归属只供过程行归位，不能让消息越过其他发言者。
  if (row.role === 'user' || row.speaker !== undefined) {
    copy.push(owned);
    return copy;
  }
  copy.splice(afterLastOf(copy, runId), 0, owned);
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
