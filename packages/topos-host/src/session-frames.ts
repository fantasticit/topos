/**
 * **内存帧表的两条规矩。**
 *
 * 会话表里那份 `record.frames`（`session-table.ts`）是 `attach` 交给刚连上来的客户端的
 * 东西。它此前建立在一个**假前提**上——「在这个进程里跑过的会话，内存帧就是它的忠实
 * 表示」。`replayHistory` 的闸正是照这条前提写的（内存里有帧就不投影日志），而这条今天
 * 不成立：**用户说的那一句从来没进过帧流**。
 *
 * 协议里没有"用户消息"这种 agent 事件（那个方向的东西不由 agent 发出）：`run-driver.ts`
 * 把文本喂进 `agent.start({ input })`，它只变成会话日志里的 `user.message`。于是凡是在本
 * 进程里跑过的会话，重新连上去拿到的都是一份**缺了用户那一轮**的帧流——转录第一条就是
 * 助手的回复，侧栏那一行退回占位的「新建任务」（`session-title.ts` 找不到用户行）。
 * 宿主是常驻进程、活得比客户端长，所以重开应用、刷新 webview、开第二个窗口都撞得上；
 * 定时任务只是**没有人打过字**的那一档，撞得最稳。
 *
 * 交互式会话平时看得见，靠的是客户端打字那一刻本地乐观加的一行（`live-state.ts` 的
 * `local-user`）——**那一行只活在那个客户端进程里**，它掩盖了这个缺口而没有补上它。
 *
 * ## 规矩一：提交时把那一轮记进帧表，**但不广播**
 *
 * 记下来，重新连上来的人就看得见了（`recordUserTurn`）。
 *
 * **不广播**是这条修法的全部要害：此刻在线的客户端正是"已经自己画过一行"的那些，
 * 补一帧过去就是两条一模一样的气泡并排。客户端那侧没有任何一处能把它们认成同一条
 * ——本地那行的标识是 `local-<第几行>`，帧那行是 `rowIdOf(runId, 'replay-user', seq)`，
 * 而插入是按位置插的、不按标识合并（`transcript-rows.ts` 的 `insertRow`）。去重要由
 * 客户端来做，而这一轮改不到客户端。
 *
 * 差别恰好落在需要它的地方：`emitFrame` 本来就只发给**此刻订阅着这条会话的**监听器，
 * 所以"记而不发"少发的，正好就是那批已经有本地气泡的人。
 *
 * ## 规矩二：同一个监听器重复 attach，不重发帧
 *
 * 有了规矩一，重复 attach 就成了规矩一的后门：客户端换个工作区再换回来会对同一条会话
 * 再 attach 一次（`host-commands.ts` 的 `loadWorkspaceScope`），而那是**同一条连接、
 * 同一个监听器**。它已经逐帧收过这条会话广播出来的一切，此时补一遍只会把那条刻意
 * 没广播的用户帧送到它面前——两条气泡照样出现。
 *
 * 判据是"这个监听器订着这条会话吗"，不是"它收过多少帧"：订着就意味着它收过每一帧
 * （`emitFrame` 的投递条件一字不差就是这个）。断线重连一定带来**新的**监听器，所以
 * 真正需要补发的那一路一帧都不少。`detach` 之后再 attach 同理——那时它真的断过。
 *
 * ## 为什么不是"放宽 `replayHistory` 的闸"
 *
 * 那条路（内存帧里没有用户轮次就照样投影日志）**实测会让内容翻倍**：`attach` 已经把
 * 内存帧发过去了，而投影帧带的是另一个运行标识（`replay-<sessionId>`），客户端按
 * 「哪一轮的第几号」去重（`transcript-model.ts` 的 `seenKeyOf`）根本挡不住它们。
 * 它修的是闸，不修那个假前提；这里修的是前提。
 */
import { randomUUID } from 'node:crypto';

import { createServerJournal, REPLAY_NOTICE_CODES } from '@topos/core/protocol';
import type { ServerJournal } from '@topos/core/protocol';

import type { SessionTable } from './session-table.js';

/**
 * 这一轮用户输入自己的运行标识。
 *
 * **每次都是新的，且与任何一次真实运行都不同名。** 帧的去重按「运行标识 + 序号」分桶
 * （`rememberFrame`），而这条帧的序号必然是 1；若它借用那次运行的标识，那次运行真正的
 * 第 1 号帧会被当成重复**直接丢掉**——助手回答的第一段在屏幕上凭空消失，没有任何一处
 * 报错。客户端那侧同理：`seenKeyOf` 用的是同一对键。
 */
function userTurnRunId(): string {
  return `user-${randomUUID()}`;
}

/**
 * 把"用户说了这一句"记进这条会话的内存帧表。**只记，不广播**（理由见文件头）。
 *
 * 形状与日志投影出来的那一条完全相同（`core/session/replay.ts` 的 `REPLAY_NOTICE_CODES.user`）：
 * 客户端已经认得它并画成定稿的用户气泡，**这一侧因此一个字都不用改**。另造一种形状
 * 等于让同一件事在实时与回放两条路上长得不一样，而那正是这个缺陷的来源。
 *
 * 会话不在内存表里就直接抛（`rememberFrame` 的 `require`）——调用点在 `submit` 里，
 * 那时它一定在。
 */
export function recordUserTurn(sessions: SessionTable, sessionId: string, text: string): void {
  const journal = createServerJournal({ runId: userTurnRunId() });
  const frame = journal.event({
    type: 'notice',
    level: 'info',
    code: REPLAY_NOTICE_CODES.user,
    message: text,
  });
  sessions.rememberFrame(sessionId, frame.seq, frame, frame.runId);
}

export interface AttachFramesOptions {
  /** 这条会话此刻在跑的那本日志；没有就是没在跑。 */
  readonly journal: ServerJournal | undefined;
  /** 内存帧表里 `fromSeq` 之后的那些。 */
  readonly remembered: readonly unknown[];
  readonly fromSeq: number;
  /** 这个监听器是不是已经订着这条会话了（规矩二）。 */
  readonly resent: boolean;
}

/** 这次 attach 该补发哪些帧。 */
export function attachFrames(options: AttachFramesOptions): readonly unknown[] {
  if (options.resent) {
    return [];
  }
  if (options.journal === undefined) {
    return options.remembered;
  }
  /*
   * 正在跑的那一轮以**日志本**为准而不是内存帧表：续传要的是"从第几号往后"，
   * 而那份序号只有日志本说得清（`resume` 会答 `ok: false`——那时补发不了，
   * 空表比一段错位的历史好）。
   */
  const result = options.journal.resume(options.fromSeq);
  return result.ok ? result.frames : [];
}
