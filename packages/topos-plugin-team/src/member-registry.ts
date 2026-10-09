/**
 * 在飞成员的**会话级名册**：谁还在跑、谁掐得掉、谁刚落了终态。
 *
 * ## 为什么必须有它，且必须挂在会话上
 *
 * 成员执行的是一条**工作项**，而工作项的作用域是 `session` 或 `workspace`；
 * `run` 是四层里最低的一层（design §2「一次任务 + span 树」）。此前成员把**父运行的**
 * 中止信号接了下去（`beginRun(session, { signal: parent.signal })`），于是团长那一轮
 * 一 `dispose`，在飞的成员当场被掐——一个 `session` 级的事实被 `run` 级的作用域终结，
 * 骨架那条「生命周期挂在作用域上，引用只许向上」方向反了。
 *
 * 用户实测到的就是这一条：「主会话会主动停止，导致派出去的成员全部被杀了，
 * team 实际运行不起来」。
 *
 * ## 三条边界
 *
 *  1. **只管在飞与中止，不管账。** 工作项树已经是账（`assignee.kind === 'member'`
 *     的那些项），第二本账必然漂移。这里连成员的结论都不存——那在黑板上。
 *  2. **不驱动执行。** 起会话、跑循环是 `composition/member.ts` 的活；本模块只发一个
 *     中止信号出去、收一个终态回来。
 *  3. **收场通知是信号，不是管道。** `claimSettled` 交出去的是「哪条工作项进了什么
 *     终态」，**不含结论正文**——把结论塞进这条路等于把 D5 禁掉的那个父子直连收件箱
 *     换个名字重开一遍。
 *
 * ## 墙钟上限：**缺省不设**，但这一格留着
 *
 * 这里曾经有一条 30 分钟的默认上限，理由是"收场条件改成『模型说完了且派出去的人都回来
 * 了』之后，一个挂死的成员会让整条会话永远转圈"。**那条默认值被撤掉了**（用户裁定）：
 * 真实任务里确实有跑得久的活——把一个 124 页的文件逐页渲染一遍、跑一整套端到端——
 * 而一条按分钟计的默认上限会在半路把它掐了，用户看到的是一次**没有任何理由的中断**。
 * 那比"挂着"更糟：挂着至少还看得出它在跑。
 *
 * **兜底没有消失，是换了主人**：用户按停（`cancelAll`）、成员自己的轮数预算、以及外部
 * 命令行那条路上任务自己的收场。上限这一格仍然接受显式赋值——谁需要谁给。
 */
import type { MemberTerminalStatus } from './protocol/member-frames.js';
import type { WorkId, WorkItem } from '@topos/plugin-work';

import { sameTeamWorkAttempt } from './work-attempt.js';

import type { MemberName } from './types.js';

/**
 * 从前那条默认上限（30 分钟）。**已经不再作为缺省生效**，保留导出只为一件事：
 * 需要给成员设一条上限的调用方有一个现成的量级可用，而不必自己拍一个数。
 *
 * 撤销的理由见本文件头「墙钟上限」一节。
 */
export const DEFAULT_MEMBER_TIMEOUT_MS = 30 * 60_000;

/** 名册上的一条在飞记录。**只有身份，没有账**——账在工作项树上。 */
export interface InFlightMember {
  readonly workId: WorkId;
  readonly member: MemberName;
}

/**
 * 一条成员落终态之后交给团长的**通知**。
 *
 * 刻意没有 `summary` 字段：结论只走黑板（D5）。这里给的是"去哪儿取"，不是"取到了什么"。
 */
export interface MemberSettlement extends InFlightMember {
  readonly status: MemberTerminalStatus;
  readonly reason?: string | undefined;
}

/** 一次登记的把手。正常返回走 `settle`；名册主动取消时会替执行体结算。 */
export interface MemberTicket {
  /** 这次成员运行该用的中止信号。**不是父运行那一个**。 */
  readonly signal: AbortSignal;
  settle(outcome: {
    readonly status: MemberTerminalStatus;
    readonly reason?: string | undefined;
  }): void;
}

export interface MemberRegistryOptions {
  /**
   * 单个成员的墙钟上限。**不给就是不设上限**——`timerFor` 在这一格缺省时根本不装定时器。
   *
   * （从前这里的缺省是 `DEFAULT_MEMBER_TIMEOUT_MS`，撤销的理由见本文件头「墙钟上限」一节。
   * 那个常量还在，但只是一个现成的量级，**不再是缺省**。）
   */
  readonly timeoutMs?: number | undefined;
  /** 到点被掐时的留痕出口。**不给就只有工作项上那条 `cancelled` 说得出话**。 */
  readonly onTimeout?: ((entry: InFlightMember, timeoutMs: number) => void) | undefined;
}

export interface MemberRegistry {
  /** 登记一个正要起跑的成员，拿回它的中止信号。 */
  begin(entry: InFlightMember, item?: WorkItem | undefined): MemberTicket;
  /** 此刻还在飞的那些。**枚举整棵树请读工作项**。 */
  inFlight(): readonly InFlightMember[];
  /** 这一项是否仍由登记时那份完整指派信封执行。 */
  matches(item: WorkItem): boolean;
  /** 挡住调用方，直到一个都不在飞。返回**等过谁**。 */
  waitFor(): Promise<readonly WorkId[]>;
  /**
   * 认领"自上次认领以来落了终态的那些"。
   *
   * **没有在飞成员时立刻交出手上的（多半是空表）**——这一条是老路径逐字不变的保证：
   * 没召集团队的会话里，认领源的行为与从前一模一样。
   */
  claimSettled(): Promise<readonly MemberSettlement[]>;
  /**
   * 掐掉**其中一条**。返回它当时在不在飞。
   *
   * 与 `cancelAll` 分开是因为触发它的是另一件事：一次**级联收尾**（父项被标成
   * `cancelled` / `failed`，整棵同域子树跟着收尾）。那时该停的只有子树里那几条，
   * 而不是这条会话上所有在飞的成员。少了它，级联取消就只改状态不掐进程——
   * 「账上写着取消了、CPU 还在烧」，那正是 `work/cancel-on-cascade.ts` 当初要修
   * 却一直没接上的那件事。
   */
  cancel(workId: WorkId, reason: string): boolean;
  /**
   * 全部掐掉并立即结算（用户按停、会话归档），**并把这份名册闩上**。
   *
   * 闩上这一半是三期补的，理由整段写在下面 {@link createMemberRegistry} 的
   * 「关停闩」小节：只掐一遍在飞的那些，挡不住**后来者**。
   *
   * 返回**掐了谁**——只含这一刻真在飞的那些，闩上之后被挡回去的不算（它们从来没起来过）。
   */
  cancelAll(reason: string): readonly WorkId[];
  /**
   * 松开关停闩。**由「这条会话上又开了一次新运行」这件事触发**，不由时间触发。
   *
   * 名册按**会话**索引而运行比会话短命，因此闩不能是永久的：用户按停之后再说一句话，
   * 那是一次全新的运行，它派的人一个都不该被上一次按停挡住。松闩的唯一调用点在
   * `runtime.ts` 的 `teamAgentExtension`——那里正是"这条会话上开始装配新一轮"。
   */
  reopen(): void;
}

interface Entry {
  readonly info: InFlightMember;
  /** 执行尝试的完整身份；只用于精确取消与存活探测，不进入对外名册。 */
  readonly item: WorkItem | undefined;
  readonly controller: AbortController;
  /** 没设上限时没有定时器（见 {@link timerFor}）。 */
  readonly timer: ReturnType<typeof setTimeout> | undefined;
  settled: boolean;
}

interface Ctx {
  /**
   * 关停闩：`cancelAll` 之后的那个原因，松闩时清掉。
   *
   * 存原因而不是一个布尔，是因为被闩挡回去的那张票要**说得出自己为什么一出生就是中止
   * 的**——一条 `AbortSignal.reason` 是空的中止，下游只能报"未知原因"。
   */
  stopped: string | undefined;
  readonly timeoutMs: number | undefined;
  readonly onTimeout: ((entry: InFlightMember, timeoutMs: number) => void) | undefined;
  readonly running: Map<WorkId, Entry>;
  readonly pending: MemberSettlement[];
  /**
   * 等着「有人收尾」的那些。收尾时全部唤醒，唤醒者再自己判断该不该继续等。
   *
   * **不是每个 id 一个 promise**：等待方要么等全部、要么等"下一条"，而收尾的是单个
   * ——一次广播加一次重新判断比维护一张表简单得多，也不会漏（与 `subagent/registry.ts`
   * 同一形状）。
   */
  readonly waiters: Set<() => void>;
}

/** 有人收尾了：唤醒所有等待者。**先清空再唤醒**，否则重新入队的那些会被当场清掉。 */
function wake(ctx: Ctx): void {
  const waiting = [...ctx.waiters];
  ctx.waiters.clear();
  for (const notify of waiting) {
    notify();
  }
}

function settleEntry(ctx: Ctx, entry: Entry, settlement: MemberSettlement): void {
  if (entry.settled) {
    return;
  }
  entry.settled = true;
  if (entry.timer !== undefined) {
    clearTimeout(entry.timer);
  }
  ctx.running.delete(entry.info.workId);
  ctx.pending.push(settlement);
  wake(ctx);
}

function cancelEntry(ctx: Ctx, entry: Entry, reason: string): void {
  entry.controller.abort(reason);
  settleEntry(ctx, entry, { ...entry.info, status: 'interrupted', reason });
}

/**
 * 闩上之后的那张票：**一出生就是中止的，而且从来没进过在飞名册**。
 *
 * 结算仍然发出去（`interrupted`），理由见 {@link createMemberRegistry} 的关停闩一节：
 * 它是那一项在树上收得了尾的唯一交待。`settle` 做成空操作——这一位没有第二个结局。
 */
function stoppedTicket(ctx: Ctx, info: InFlightMember, reason: string): MemberTicket {
  const controller = new AbortController();
  controller.abort(reason);
  ctx.pending.push({ ...info, status: 'interrupted', reason });
  wake(ctx);
  return { signal: controller.signal, settle: (): void => undefined };
}

/**
 * 造一份会话级名册。
 *
 * ## 关停闩：为什么 `cancelAll` 必须留下一个状态，而不只是扫一遍
 *
 * `cancelAll` 是**一次性扫描**——它掐的是"调用那一刻在飞的那些"。而用户按停的那条路上，
 * 名册此刻很可能**一个人都没有**：一位成员刚收场（名册已被划掉）、自动派发正卡在
 * `awaitTerminal` 里等它的终态写回。按停扫过一遍空名册之后，那一趟派发醒过来、照跑，
 * `begin` 交出一张**全新的、没被中止的**票——用户按下的那一下于是什么都没停住，
 * 而 `runTurns` 的 `finally` 还要去等这个刚起来的人——**而且现在没有上限可等**
 * （缺省不设墙钟，见本文件头），所以这一条闩不上的话，那一趟等待没有尽头。
 *
 * 闩上之后，`begin` 交出的是**一张已经中止、且已经结算掉的票**：
 *
 *  - 信号一出生就是 aborted，成员那一轮起不来、当场收场；
 *  - **不进 `running`**，因此 `waitFor()` 不会为它多等一秒；
 *  - 结算照发（`interrupted`），于是那一项在树上仍然收得了尾——工作项状态是别人写的，
 *    这里一个字都不许少交待。
 *
 * 闩由 {@link MemberRegistry.reopen} 松开，触发者是"这条会话上又装配了一次新运行"。
 */
/**
 * 这一位的墙钟定时器。**没给上限就不装**——不装比装一个大数好：后者仍然是一条会到期的
 * 线，只是把"没有理由的中断"推远了一点。
 *
 * 装了的话**不许因为它让进程退不出去**：名册活得和会话一样久，而一个长定时器会把一次
 * 本该结束的 sidecar 拖到到期那一刻。`unref` 只有 Node 有，因此按可选调用写——
 * 本包在浏览器里也要能引。
 */
function timerFor(ctx: Ctx, info: InFlightMember): ReturnType<typeof setTimeout> | undefined {
  const limit = ctx.timeoutMs;
  if (limit === undefined) {
    return undefined;
  }
  const timer = setTimeout(() => {
    ctx.onTimeout?.(info, limit);
    const current = ctx.running.get(info.workId);
    if (current !== undefined) {
      cancelEntry(
        ctx,
        current,
        `成员 ${info.member} 运行超过 ${String(limit)}ms 仍未结束，已按时长上限终止`,
      );
    }
  }, limit);
  (timer as { unref?: () => void }).unref?.();
  return timer;
}

export function createMemberRegistry(options: MemberRegistryOptions = {}): MemberRegistry {
  const ctx: Ctx = {
    stopped: undefined,
    // **不给就是不设**：`undefined` 在下面那一处表示"不装定时器"，不是"用默认值"。
    timeoutMs: options.timeoutMs,
    onTimeout: options.onTimeout,
    running: new Map<WorkId, Entry>(),
    pending: [],
    waiters: new Set<() => void>(),
  };

  return Object.freeze({
    begin(info: InFlightMember, item?: WorkItem): MemberTicket {
      const stopped = ctx.stopped;
      if (stopped !== undefined) {
        return stoppedTicket(ctx, info, stopped);
      }
      const controller = new AbortController();
      const timer = timerFor(ctx, info);
      const entry: Entry = {
        info,
        item: item === undefined ? undefined : structuredClone(item),
        controller,
        timer,
        settled: false,
      };
      ctx.running.set(info.workId, entry);
      return {
        signal: controller.signal,
        settle: (outcome): void => {
          settleEntry(ctx, entry, {
            ...info,
            status: outcome.status,
            ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
          });
        },
      };
    },

    inFlight(): readonly InFlightMember[] {
      return [...ctx.running.values()].map((entry) => entry.info);
    },

    matches(item: WorkItem): boolean {
      const active = ctx.running.get(item.id)?.item;
      return active !== undefined && sameTeamWorkAttempt(active, item);
    },

    async waitFor(): Promise<readonly WorkId[]> {
      const awaited = [...ctx.running.keys()];
      while (ctx.running.size > 0) {
        await new Promise<void>((resolve) => ctx.waiters.add(resolve));
      }
      return awaited;
    },

    async claimSettled(): Promise<readonly MemberSettlement[]> {
      /*
       * **手上有就先交手上的**，一条在飞的都没有时交空表。两者的顺序不能反：
       * 最后一个成员收尾之后 `running` 就空了，先看在飞的话那条通知会被永远压在队列里。
       */
      while (ctx.pending.length === 0 && ctx.running.size > 0) {
        await new Promise<void>((resolve) => ctx.waiters.add(resolve));
      }
      return ctx.pending.splice(0, ctx.pending.length);
    },

    cancel(workId: WorkId, reason: string): boolean {
      const entry = ctx.running.get(workId);
      if (entry !== undefined) {
        cancelEntry(ctx, entry, reason);
      }
      return entry !== undefined;
    },

    cancelAll(reason: string): readonly WorkId[] {
      // **先闩后扫**：反过来的话，扫描与落闩之间起来的那一位既没被扫到、也没被闩住。
      ctx.stopped = reason;
      const stopped = [...ctx.running.keys()];
      for (const entry of [...ctx.running.values()]) {
        cancelEntry(ctx, entry, reason);
      }
      return stopped;
    },

    reopen(): void {
      ctx.stopped = undefined;
    },
  });
}
