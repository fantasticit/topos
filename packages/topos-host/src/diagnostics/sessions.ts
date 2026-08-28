/**
 * **把选中的那些会话的完整现场读上来。**
 *
 * ## 为什么包里非有它不可
 *
 * 上一版的诊断包只装定时任务的配置与运行记录，而 `AutomationRunRecord` 里只有
 * 窗口、结局与一份任务定义的快照——**一个字的过程都没有**。排障的人拿到它，说得清
 * "当时读到的是哪一版定义"，说不清"这次运行读了什么、调了什么、错在哪"。而用户
 * 报的恰恰是后者：「它跑了，但结果不对」。
 *
 * ## 装的是原样的事件记录，不是摘要
 *
 * 与「模型可见即已记录」同一条：折叠、归因、措辞都是消费者那一侧的事，这里只负责把
 * 字节交出去。装摘要的话，读包的人问的每一个新问题都要我们改一次导出的实现，
 * 而他手上那份包已经没法回答了。
 *
 * ## 子会话跟着父会话走，不各占一行
 *
 * 派了专家出去的那一轮，大头全在子会话里。它们**不在清单上单独出现**（`targets.ts`
 * 滤掉了派生标识），因此只能从这里带走；单独占一行的话，同一份内容会在包里出现两次，
 * 而读包的人会以为那是两次不同的运行。
 *
 * ## 一条读不出来不拖垮其余
 *
 * 与「任务文档坏了也进包」一字不差：这份包的价值就在于尽量全。读不出来时那一条落
 * `note`，`records` 是**空数组**——说明不混进记录里，否则读包的人（以及将来那个解析器）
 * 看到的是"这条会话有 1 条记录"。
 */
import type { ChildSessionLog } from '@topos/core/observability';

import type { ToposHost } from '../host.js';
import { childLogsOf, listAllSessionEntries, readSessionLog } from '../session-logs.js';

/** 要带走的一条会话：它是谁、住在哪、（如果有）由哪条定时任务触发。 */
export interface SessionRef {
  readonly sessionId: string;
  /**
   * 它住在哪。**空串即"不知道"**——用户直接勾中一条标识、而它又不在盘上索引里时，
   * 我们连它原本属于哪个工作区都说不出来。这一位与"知道是哪个但那个打不开"必须
   * 分得开，`missingNote` 的措辞就靠它。
   */
  readonly workspaceId: string;
  readonly automationTaskId?: string;
  /**
   * **这一条是从一条真实的运行记录推出来的。**
   *
   * 只有它为真时，包里才说得出「这次触发留下了运行记录」——否则那句话没有任何东西
   * 背书：`refOf` 那条路只看标识的形状（`auto-<taskId>-*`）加"那条任务存在"，
   * 这一趟根本没读过它的运行记录。
   *
   * **内部用，不进包**（`collectSessions` 逐字段搭输出，不 `...ref` 整个摊开）。
   */
  readonly viaRunRecord?: boolean;
}

/** 包里一条会话的样子。**字段名就是它在文件里的样子。** */
export interface ExportedSession {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly automationTaskId?: string;
  /** 原样的事件记录（`StoredRecord<SessionEvent>[]`）。读不出来时是空数组。 */
  readonly records: readonly unknown[];
  /** 它派出去的子代理与成员会话，递归。 */
  readonly children: readonly ChildSessionLog[];
  /** 这条为什么没读到。读到了就缺席。 */
  readonly note?: string;
}

/**
 * 盘上会话的一份索引。
 *
 * 两张表各有各的用处，合不成一张：`homeOf` 回答"这条会话住哪"（选中的标识要据此
 * 找到工作区），`siblingsOf` 回答"这个工作区里还有哪些会话"（`childLogsOf` 要拿
 * 整份候选集去认孩子，而孩子本身不在选中的清单里）。
 */
export interface SessionIndex {
  readonly homeOf: ReadonlyMap<string, string>;
  readonly siblingsOf: ReadonlyMap<string, readonly string[]>;
  /** 这一趟根本打不开的工作区。**非空即这份索引是不完整的。** */
  readonly unreadableWorkspaces: readonly string[];
}

/** 扫一遍盘上的会话。**不读任何一份日志**——那是下一步的事。 */
export async function indexSessions(host: ToposHost): Promise<SessionIndex> {
  const homeOf = new Map<string, string>();
  const siblingsOf = new Map<string, readonly string[]>();
  const unreadableWorkspaces: string[] = [];
  for (const group of await listAllSessionEntries(host)) {
    if (group.unreadable) {
      unreadableWorkspaces.push(group.workspaceId);
      continue;
    }
    const ids = group.entries.map((entry) => entry.sessionId);
    siblingsOf.set(group.workspaceId, ids);
    for (const sessionId of ids) {
      homeOf.set(sessionId, group.workspaceId);
    }
  }
  return { homeOf, siblingsOf, unreadableWorkspaces };
}

/** 读不出来时那句说明。不塞错误对象：它序列化之后常常是个空对象。 */
function noteOf(error: unknown): string {
  return `这条对话的日志未能读取：${error instanceof Error ? error.message : String(error)}`;
}

/**
 * **"没读到"有三种，包里必须分得开。**
 *
 * 一、**盘上根本没有这条会话**。对一次触发来说这是一条实打实的结论：留下了运行记录，
 * 却没有留下任何对话——后台服务当时可能根本没走到开会话那一步。少了这个判断，
 * 它会与"这次运行什么都没干"长成同一个样子：`EventStore` 对一条不存在的流回的是
 * **空数组**而不是错误。
 *
 * 二、**它所在的工作区这一趟打不开**（卷没挂上、目录被改名、清单坏了）。日志很可能
 * 好端端躺在盘上，只是这次问不上。并进第一种的话，会在一条**手工开**的对话上摆出
 * 「这次触发留下了运行记录」——一句两处都错的话。
 *
 * 三、**读它的时候出错了**（`noteOf`）。那是这台机器上的一次真实失败，带着它自己那条错。
 *
 * 第一种的措辞还要**看有没有一条运行记录背书**：`viaRunRecord` 为真才说得出
 * 「留下了运行记录」。只按 `automationTaskId` 判是错的——那一位在直接勾中一条会话
 * 的那条路上只意味着"标识形状像一次触发、且那条任务存在"，**这一趟根本没读过它的
 * 运行记录**，而那正是这个文件立志要消灭的那类自信的编造。
 */
function missingNote(ref: SessionRef, unreadableCount: number): string {
  const head = `盘上找不到对话「${ref.sessionId}」的日志`;
  const body =
    ref.viaRunRecord === true
      ? `${head}：这次触发留下了运行记录，却没有留下对话内容。`
      : `${head}。它可能已被删除。`;
  /*
   * **只在真的说不准时才补这一句。**
   *
   * `workspaceId` 非空即它是**真信息**（来自运行记录里的任务快照，说得出这次触发本该
   * 在哪跑）；那个工作区又读得开、会话却不在索引里，那就是它确实没了——它不可能藏在
   * 另一个打不开的工作区里。这时补一句"也可能在其中之一"，等于把排障的人指向一个
   * 线索根本不在的地方。
   *
   * 空串才是真的不知道：用户直接勾了一条标识，而它不在盘上索引里。那时"它没了"与
   * "它在某个这趟打不开的工作区里"在这一层分不出来。
   */
  return unreadableCount === 0 || ref.workspaceId !== ''
    ? body
    : `${body}（本次有 ${String(unreadableCount)} 个工作区未能打开，它也可能在其中之一。）`;
}

/** 第二种（见 {@link missingNote}）：**问都没问上**，不等于它不存在。 */
function unreachableNote(ref: SessionRef): string {
  return (
    `对话「${ref.sessionId}」所在的工作区「${ref.workspaceId}」这一趟打不开，` +
    '因此没有取到它的日志。这不等于它不存在——那份日志可能仍在盘上。'
  );
}

/**
 * 把这些会话读上来。**顺序照给进来的那个**——调用方已经排过了，这里再排一次等于
 * 让"包里的顺序由谁决定"有两个答案。
 */
export async function collectSessions(
  host: ToposHost,
  refs: readonly SessionRef[],
  index: SessionIndex,
): Promise<readonly ExportedSession[]> {
  const unreachable = new Set(index.unreadableWorkspaces);
  const out: ExportedSession[] = [];
  for (const ref of refs) {
    /*
     * **逐字段搭，不 `...ref` 整个摊开。** `viaRunRecord` 是这一层内部的判据，
     * 摊进包里等于让读包的人多认一个只对我们有意义的字段。
     */
    const head = {
      sessionId: ref.sessionId,
      workspaceId: ref.workspaceId,
      ...(ref.automationTaskId === undefined ? {} : { automationTaskId: ref.automationTaskId }),
    };
    const home = index.homeOf.get(ref.sessionId);
    if (home === undefined) {
      /*
       * `ref.workspaceId` 对得上一个打不开的工作区时，那是**真信息**（它来自运行记录里
       * 的任务快照，说得出这次触发本该在哪跑）；对不上时只能走"不确定"那一档。
       */
      const note = unreachable.has(ref.workspaceId)
        ? unreachableNote(ref)
        : missingNote(ref, unreachable.size);
      out.push({ ...head, records: [], children: [], note });
      continue;
    }
    const candidates = index.siblingsOf.get(home) ?? [];
    try {
      out.push({
        ...head,
        // **以盘上那份为准**：`ref.workspaceId` 可能来自一份任务定义的快照，
        // 而任务被改到别的工作区之后，那一位说的是"它现在该在哪跑"，不是"它当时跑在哪"。
        workspaceId: home,
        records: await readSessionLog(host, home, ref.sessionId),
        children: await childLogsOf(host, home, ref.sessionId, candidates),
      });
    } catch (error: unknown) {
      out.push({ ...head, records: [], children: [], note: noteOf(error) });
    }
  }
  return out;
}
