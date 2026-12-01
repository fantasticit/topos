/**
 * **内存帧表的两条规矩。**
 *
 * 会话表里那份 `record.frames`（`session-table.ts`）是 `attach` 交给刚连上来的客户端的
 * 东西。它此前建立在一个**假前提**上——「在这个进程里跑过的会话，内存帧就是它的忠实
 * 表示」。旧版 `replayHistory` 的闸曾照这条前提写成「内存里有帧就不投影日志」，而这条
 * 当时不成立：**用户说的那一句从来没进过帧流**。
 *
 * 协议里没有"用户消息"这种 agent 事件（那个方向的东西不由 agent 发出）：`run-driver.ts`
 * 把文本喂进 `agent.start({ input })`，它只变成会话日志里的 `user.message`。于是凡是在本
 * 进程里跑过的会话，重新连上去拿到的都是一份**缺了用户那一轮**的帧流——转录第一条就是
 * 助手的回复，侧栏那一行退回占位的「新建任务」（`session-title.ts` 找不到用户行）。
 * 宿主是常驻进程、活得比客户端长，所以重开应用、刷新 webview、开第二个窗口都撞得上；
 * 后台创建的会话只是**没有人打过字**的那一档，撞得最稳。
 *
 * 交互式会话平时看得见，靠的是客户端打字那一刻本地乐观加的一行（`live-state.ts` 的
 * `local-user`）——**那一行只活在那个客户端进程里**，它掩盖了这个缺口而没有补上它。
 *
 * ## 规矩一：提交时把那一轮记进帧表，**并且发出去**
 *
 * 记下来，重新连上来的人就看得见了；发出去，此刻开着的人才看得见。两件事由
 * `ToposHost.emitFrame` 一次做完（它先 `rememberFrame` 再按会话作用域投递）。
 *
 * **这里从前是「记而不发」**，理由是：那时在线的客户端正是"已经自己画过一行"的那些
 * （`live-state.ts` 的本地乐观行），补一帧过去就是两条一模一样的气泡并排——而客户端
 * 那侧没有任何一处能把它们认成同一条：本地那行的标识是 `local-<第几行>`，帧那行是
 * `rowIdOf(runId, 'replay-user', seq)`，插入按位置不按标识合并。
 *
 * **那条前提已经被移除**（会话队列那一轮，`openspec/changes/topos-session-queue` 的
 * D4）：客户端提交时不再乐观画进对话流——排着的那一句进队列条，真正开跑的那一句
 * 等这一帧。用户气泡因此收敛到**一个**来源，"本地行与投影帧两套形状、中间没有去重"
 * 这个既有隐患一并消掉。
 *
 * 位置正好卡在需要的那一刻：本函数的调用点在排队早返回**之后**、driver **之前**，
 * 排着的那一句要等下一次放行才发得出去——因此不必发明任何新字段来说"这一项开跑了"。
 *
 * **仍然只发给订着这条会话的人**：`emitFrame` 的投递条件一字未改。里面装的是用户
 * 原文，没有理由送到一个从未打开过这条会话的窗口。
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
 * ## 为什么历史恢复仍要切分来源
 *
 * 无条件同时投影全量日志与补发全量内存帧**实测会让内容翻倍**：两者运行标识不同，
 * 客户端按「哪一轮的第几号」去重挡不住。现在 `replayHistory` 按接管序号只补日志前缀，
 * `attach` 只补本进程内存后缀；这里继续保证后缀自身包含完整的用户轮次。
 */
import { deliverEnvelope, sessionStatusSnapshot } from './envelope.js';
import { primeSessionHolder } from './session-input-claim.js';
import type { AgentEnvelope } from './types.js';
import { randomUUID } from 'node:crypto';

import { createServerJournal, REPLAY_NOTICE_CODES } from '@topos/core/protocol';

import { keepLatestPending } from './pending-coalesce.js';
import type { ToposHost } from './host.js';
import type { ServerFrame, ServerJournal } from '@topos/core/protocol';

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
 * "用户说了这一句"那一帧。**记与发都由调用方做**——`ToposHost.emitFrame` 一次完成
 * 两件事，而它的投递作用域正是我们要的那个（只给订着这条会话的人）。
 *
 * 形状与日志投影出来的那一条完全相同（`core/session/replay.ts` 的 `REPLAY_NOTICE_CODES.user`）：
 * 客户端已经认得它并画成定稿的用户气泡，**那一侧因此一个字都不用改**。另造一种形状
 * 等于让同一件事在实时与回放两条路上长得不一样，而那正是这个缺陷当初的来源。
 */
export function userTurnFrame(text: string, at: number): ReturnType<ServerJournal['event']> {
  return createServerJournal({ runId: userTurnRunId() }).event({
    type: 'notice',
    level: 'info',
    code: REPLAY_NOTICE_CODES.user,
    message: text,
    at,
  });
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

/**
 * 这次 attach 该补发哪些帧。
 *
 * **出口统一过一遍参数接收进度的合并**（`pending-coalesce.ts`）：内存帧表按会话留
 * 全量，其中每次工具调用的进度帧只有最后一条还有意义。日志回放那条路一直这么做，
 * 这条路此前不做——同一段历史于是两个走法，实测客户端折叠差 31 倍。
 */
export function attachFrames(options: AttachFramesOptions): readonly unknown[] {
  return keepLatestPending(
    framesToSend(options),
    (frame) =>
      typeof frame === 'object' && frame !== null && 'event' in frame
        ? ((frame as { event?: { type?: unknown; callId?: unknown } }).event ?? undefined)
        : undefined,
    (frame) =>
      typeof frame === 'object' && frame !== null && 'runId' in frame ? frame.runId : undefined,
  );
}

function framesToSend(options: AttachFramesOptions): readonly unknown[] {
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
  if (!result.ok) {
    return [];
  }
  // 内存帧表保留跨运行的首次到达顺序，日志本仅补足缺席的当前运行帧。
  const rememberedSeqs = new Set(
    options.remembered.flatMap((frame) =>
      typeof frame === 'object' &&
      frame !== null &&
      'runId' in frame &&
      frame.runId === options.journal?.runId &&
      'seq' in frame
        ? [frame.seq]
        : [],
    ),
  );
  return [
    ...options.remembered,
    ...result.frames.filter((frame) => !rememberedSeqs.has(frame.seq)),
  ];
}

/**
 * **此刻有没有客户端正看着这条会话。**
 *
 * 接管一次网页打开之前必须问这一句（`tool-gate.ts`）：接管的意思是"命令不执行、网页改在
 * 预览区里画"，而画它的前提是**有一个预览区在**。没人订着的时候（后台作业起的
 * 会话、用户从没打开过的那条）照样接管的话，结局是命令被吞掉、网页哪儿都不出现，而模型
 * 收到的是"用户当前可以看到它"——一次没有任何一处会报错的静默失败，且**比改动前更糟**：
 * 改动前系统浏览器至少真的弹出来了。
 *
 * 判的是 `attach` 过的那张表而不是"连着几个客户端"：带内容的信封本来就只发给订过这条
 * 会话的连接（`deliverScoped`），连着不等于在看这一条。
 */
export function hasAttachedViewer(
  attached: ReadonlyMap<unknown, ReadonlySet<string>>,
  sessionId: string,
): boolean {
  for (const sessions of attached.values()) {
    if (sessions.has(sessionId)) {
      return true;
    }
  }
  return false;
}

/** 先按原运行记入会话帧表，再向订阅者交付。 */
export function rememberAndDeliverFrame(
  host: ToposHost,
  sessionId: string,
  frame: ServerFrame,
): void {
  if (host.sessions.rememberFrame(sessionId, frame.seq, frame, frame.runId)) {
    host.deliverScoped(sessionId, { type: 'frame', sessionId, frame });
  }
}

/** 在内存补发之后同步未决请求、队列与会话归属。 */
export function finishSessionAttach(
  host: ToposHost,
  listener: (envelope: AgentEnvelope) => void,
  sessionId: string,
): void {
  const session = host.sessions.get(sessionId);
  if (session !== undefined) {
    /*
     * **收尾这一条把"还等不等人答"一次说清**（`AgentEnvelope` 的 `pending`）。
     *
     * 上面补发的帧里可能有当初那次审批的 `request` 帧——内存帧表从不清空，而它
     * 与一次**活着的**提问在帧上长得一模一样。客户端凭帧只能猜，猜的结果是用户
     * 退出应用再打开之后，一条早就答过的审批又摆到面前等着点。
     *
     * 停着的槽在 `RequestHub` 手里，兑现了就删；所以这里给的是事实而不是推断。
     * 位置**必须在补发之后**：客户端拿它整体替换，早于那批帧就会被随后到达的
     * 历史帧重新塞满。
     */
    deliverEnvelope(listener, {
      ...sessionStatusSnapshot(session),
      pending: host.requests.list(sessionId).map((one) => ({ id: one.id, request: one.request })),
    });
    /*
     * **队列也补一条**，理由与上面那条 `pending` 一字不差：刚连上来的客户端手里没有
     * 任何队列，而队列的变更是广播出去的——它没赶上的那些，只有这里补得回来。
     * 队列为空时发的是**空表**而不是不发（同 `types.ts` 那一档）。
     *
     * 借 `emitQueue` 而不是就地拼一遍：此刻这个监听器已经在 `attached` 里，它收得到；
     * 其余订着这条会话的人会**多收一份全量快照**，而全量快照是幂等的——重复发一次
     * 不会错，换来的是这一份的构造只有一个落点。
     */
    host.emitQueue(sessionId);
    // 归属事实只在日志里：读出来记下再补一份，恢复空窗才认得出这条会话归谁（S-APP-14）。
    void primeSessionHolder(host, sessionId);
  } else {
    // 生产入口已完成历史回放；没有内存运行记录，就没有本进程仍在执行的运行。
    // 只交付快照，不为查看历史创建会话、接管写锁或更新活动顺序。
    deliverEnvelope(listener, {
      type: 'status',
      sessionId,
      phase: 'idle',
      statusRevision: 0,
      pending: host.requests.list(sessionId).map((one) => ({ id: one.id, request: one.request })),
    });
  }
}
