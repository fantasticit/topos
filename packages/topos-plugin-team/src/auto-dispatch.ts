/**
 * **自动派发**：把此刻派得出去的成员项推到进行中。
 *
 * ## 要写的只有一句话
 *
 * 派发这件事本身早就有了——`@topos/plugin-work` 的 `dispatchingWorkStore` 做到「任何项
 * **进入** `in_progress` 就交给执行体」，级联与失败出口它也裁决好了。所以本模块真正干的
 * 只有一件事：**挑一个就绪项，把它 `update` 成 `in_progress`**。起进程、掐进程、
 * 「写成功但起失败怎么办」一律不在这里。
 *
 * ## 五道闸，每一道都指向一个具体的坏结局
 *
 *  1. **就绪判据不在本文件里重写一份。** 一律问 `@topos/plugin-work` 的 `entryProblem`
 *     ——它内部就是 `depends.ts` 的 `readyOf`（判据是前置全 `done` 或被豁免），外加同层
 *     名额与审批那两道。照着抄一份的下场 `gates.ts` 的文件头已经写死了：
 *     「闸门说不行、调度器说就绪」这种没人解释得清的死循环。**多问一道也是有意的**：
 *     一条同层被占着的项现在**不会**被挑中，而不是挑中之后在写入那一刻被拒。
 *
 *  2. **本进程还在飞的成员不碰**，判据只有一个——`MemberRegistry.inFlight()`。
 *     （`plugin-work` 的 `orphanWorkOf` 现在**捞得到**成员项了，但它仍不是这条闸的
 *     等价物：它答的是「握着它的那个**实例**还在不在」，用在冷启动那一刻；这里问的是
 *     「本进程此刻谁还在飞」。同一棵树上两个不同的问题，合并任何一个都会派错。）
 *     本轮已经派出去的那些也一并算进"忙"：执行体登记进名册这件事发生在别人家里，
 *     **不该由本模块假定它一定发生了**。
 *
 *  3. **读 → 挑 → 写在同一个临界区。** `store.ts` 的队列只串行化单次 `apply`，
 *     这段决策整个在锁外面，两个并发的派发点会各自挑中同一项。锁按**存储实例**索引，
 *     而存储实例由 `workStoreFor` **按 `RunContext` 记一份**——因此这把锁的互斥范围
 *     是**同一次运行**，不是"同一棵树"。
 *
 *     **别把它读大一档。** 一棵树可以同时被多次运行看着（团长这一轮、另一条会话里的
 *     另一轮、重启之后的下一个实例），它们各自 `workStoreFor` 出来的是**不同的**存储
 *     对象，`WeakMap` 里是不同的键，这把锁一次都不会让它们排队。跨运行那一层真正
 *     挡住"同一项被起两次"的是 `plugin-work` 的 `dispatch.ts`：它只对**改之前不是
 *     进行中**的项调执行体，于是后到的那次 `update` 写得进去、却派不出第二个进程。
 *     本锁省下的是这之前的那半场——同一次运行里两个派发点各自挑中同一项，导致
 *     **另一条本该被派的项这一轮丢掉**。
 *
 *  4. **前置的结论去哪儿取，由成员执行体在起跑时告诉它**（`member.ts` 的
 *     `dependencyBriefing`），**不写进工作项正文**。黑板是纯拉取的，这一句不能省；
 *     但它是一句给模型的机器指令（工具名 + `topic=` 键），而工作项正文会经
 *     `member.started.task` 原样画到团队看板上给用户看
 *     （`control/rules/user-facing-copy.md` 禁令一）。同一个字符串没有两个读者的余地，
 *     所以两个读者各走各的通道：正文只留团长写下的话，机器指令只进模型请求。
 *     顺带补上一个缺口——团长**手动**推进一条有前置的项时，从前一个字都没有。
 *
 *  5. **用户按停之后一个人都不许再起。** 这一条是三期补的，它堵的是一条**纯代码、
 *     不需要任何并发巧合**的路：成员收场 → `awaitTerminal` 开始等 → 用户按停
 *     （`abortCurrentRun` 掐信号 + `cancelAll` 扫一遍在飞名册，而此刻名册上**恰好一个
 *     都没有**）→ `awaitTerminal` 返回 → 本模块照跑 → 起一位**全新的、没被中止的**成员
 *     → `runTurns` 的 `finally` 走到 `settleMembers` 去等它，上限是名册那个墙钟
 *     （缺省 30 分钟）。用户按下的那一下于是变成"再等半小时"。
 *
 *     **两处一起堵，缺一处都不够**：这里判信号，挡住"中止已经到了才开始的那一趟"；
 *     `MemberRegistry` 那边有一道关停闩，挡住"这一趟已经开始、中止在中途到达"——
 *     `cancelAll` 本身只是一次性扫描，它对**后来者**一无所知。
 *
 * ## 一条本模块自己的裁决：**派得出去的一律推**（`topos-team-orchestration` D5）
 *
 * 上一版这里写的是「只推有 `dependsOn` 声明的项」，理由是"一个没声明前置的待办恒为
 * 就绪，自动推等于**替团长做了他还没做的编排决定**"。**那条理由反过来才对**：
 * `work_create` 带上 `assignee: member` 这个动作**本身就是**编排决定，再要求一次
 * `work_update` 只是让模型替运行时记账。实测的现象是团长建完三项就停在那里等下文——
 * 它以为自己已经把活派出去了，而它说得没错。
 *
 * 那条裁决唯一说对的半句是"**他可能在等用户拍板**"。那半句**没有被扔掉，是换了落点**：
 *
 *  - "等一个人 / 一次审批 / 一份配额"这类等待，在树上的表达是 `blocked`——本模块因此
 *    **只推 `pending`**。判据落在状态上，而不是"哪几种受阻原因不算数"：受阻原因是一张
 *    会长的枚举，逐条列举等于每加一种就多一个漏判的机会；而"条件满足了"在树上**只有
 *    一种表达**——`resumeBlocked` 把它挪回 `pending`（前置完成、用户答了、配额回来了
 *    走的都是这一条）。收窄到 `pending` 因此一条真实路径都没堵掉。
 *
 *    **它顺手堵掉的第二个洞比第一个更硬**：旧判据收 `blocked`，而 `approvalMissing`
 *    的唯一放行条件恰恰是 `blocked + awaiting-approval`——于是旧代码会在**审批还没批
 *    下来**的时候把一个 `needsApproval` 的成员项推出去。"开工前问过人没有"是那道闸的
 *    全部意义，而自动派发从这条缝里整个绕了过去。
 *  - "我还没想好，先摆着"这个意图**得有个地方写下来**，否则建项这个动作就没法只表达
 *    一半。那个地方是 `WorkItem.hold`（`work_create` / `work_update` 各有一格入参）：
 *    压着的项自动派发一律跳过，而团长自己仍然推得动它——`hold` 不是一道闸。
 */
import { entryProblem, type WorkId, type WorkItem, type WorkStore } from '@topos/plugin-work';
import { isTerminalStatus } from '@topos/plugin-work';

import type { InFlightMember } from './member-registry.js';
import { memberParamsOf, type MemberName } from './types.js';

type Index = ReadonlyMap<WorkId, WorkItem>;

/** 第一次轮询的间隔。**只当 tick 用**，不是"睡一会儿再断言"。 */
const TICK_MS = 5;

/**
 * 退避的上限。**不让它无限翻倍**：翻过头之后，一次本来 5ms 就等到的写回要多等一整段。
 */
const MAX_TICK_MS = 80;

/**
 * 等终态写回的默认**墙钟**上限。到点仍未落盘就不再等，见 {@link awaitTerminal}。
 *
 * ## 为什么是墙钟，不是轮数
 *
 * 上一版是「400 轮 × 5ms ≈ 2 秒」——**那个约等号是错的**，而且错得随会话长度走。
 * `store.load()` 每一轮都要把会话事件流整条读盘 + 逐行 `JSON.parse` + 从头重放，
 * 代价与树的大小几乎无关、与**会话有多长**成正比。本仓实测（真 `createLocalEventStore`）：
 * 20 项 / 0 条会话事件时一轮 0.43ms，满预算 ≈2.2 秒；200 项 / 2 万条 800B 会话事件时
 * 一轮 **31.5ms**，满预算 **≈14.6 秒**——十几秒的 100% 事件循环占用，团长这一轮整个停住。
 *
 * 轮数预算无法表达"最多等多久"，而"最多等多久"才是这里唯一想说的话。
 */
const DEFAULT_TERMINAL_BUDGET_MS = 2_000;

// ── 临界区 ────────────────────────────────────────────────────────────────

/**
 * 按**存储实例**索引的互斥锁——也就是**按运行**（文件头第 3 条）。
 *
 * `WeakMap` 而不是 `Map`：键是存储对象本身，运行结束之后那把锁跟着它一起被回收，
 * 不留一张只增不减的表。
 */
const locks = new WeakMap<WorkStore, Promise<unknown>>();

/** 把一段"读 → 挑 → 写"整个排进同一条队。**失败不传播**：一次失败不该锁死后面所有次。 */
export function withStoreLock<T>(store: WorkStore, task: () => Promise<T>): Promise<T> {
  const previous = locks.get(store) ?? Promise.resolve();
  const next = previous.then(task, task);
  locks.set(
    store,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

// ── 等终态 ────────────────────────────────────────────────────────────────

/**
 * 要等的一条。
 *
 * `member` 是**逃生舱二**的入参（见 {@link awaitTerminal}）：不给就只剩"落终态"与
 * "不在树上"两条出路。
 */
export interface TerminalWaitTarget {
  readonly workId: WorkId;
  /** 刚收场的那一位。认不出成员时不给。 */
  readonly member?: MemberName | undefined;
}

export interface TerminalWaitOptions {
  /** 墙钟上限，缺省 {@link DEFAULT_TERMINAL_BUDGET_MS}。 */
  readonly budgetMs?: number | undefined;
  /** 一次轮询间隔。用例注入它来把等待变成确定的东西。 */
  readonly tick?: ((waitMs: number) => Promise<void>) | undefined;
  /** 墙钟读数。用例注入它来把预算变成确定的东西。 */
  readonly now?: (() => number) | undefined;
}

/**
 * 这一条**不必再等**了吗。三条出路，缺一条就有一整类收场要烧掉整份预算。
 *
 *  1. **落了终态**——等到了，正常出口。
 *  2. **不在树上**——名册被直接 `begin` 出来、项已被移除，那条写回永远不会来。
 *  3. **在树上、但已经不归刚收场的那一位**——这一条是三期补的，它对应一条**真实且
 *     不罕见**的收场：Team 的成员执行器发现工作项已经改派时**跳过**终态写回，
 *     于是那一项会继续保持 `in_progress`。
 *     前两条都认不出它：它在树上、也不是终态。少了这一条，每一次改派收场都要把整份
 *     预算烧光，而那份预算在一条长会话上是十几秒的满负荷读盘。
 *
 * **判据与成员执行器的归属检查同源**（`assignee` 上的那个成员名），不是另造一份
 * "还归不归它"。
 */
function noLongerPending(index: Index, target: TerminalWaitTarget): boolean {
  const found = index.get(target.workId);
  if (found === undefined || isTerminalStatus(found.status)) {
    return true;
  }
  return target.member !== undefined && memberParamsOf(found.assignee) !== target.member;
}

/**
 * 等到这几项在**树上**真的落了终态（或明确不必再等）。
 *
 * ## 为什么必须等
 *
 * 名册上那条记录被划掉（`ticket.settle`）是成员 `finally` 的**最后一句**，而工作项终态
 * 写回还要再过一次 `.then` + 一次 `store.load()`（`work-executor.ts`）。也就是说
 * 认领源醒来那一刻，刚收场那一项在树上**仍然是 `in_progress`**——此时去算它的后继，
 * 得到的永远是"还不就绪"，于是自动派发**每一次都恰好落空**，且没有任何一处会报错。
 *
 * ## 为什么等不到也照样往下走
 *
 * 这次等待是一次**优化**，不是安全前提：闸门（`entryProblem`）在写入那一刻仍然拦着，
 * 前置没落 `done` 就一项都派不出去。等不到时继续跑一遍派发，是因为**这一轮可能还有别的
 * 项早就就绪了**（上一次收场时同层正忙）；直接返回等于把那些一起丢掉。
 *
 * ## 预算按墙钟、间隔按退避
 *
 * 两者都是三期改的，理由分别写在 {@link DEFAULT_TERMINAL_BUDGET_MS} 与
 * {@link MAX_TICK_MS} 上。退避这一半单独说一句：一次写回要么几毫秒内就到（正常路径），
 * 要么根本不会到（上面那三条出路之外的形态）。定频轮询把这两种情形按同一个代价收费，
 * 而后者恰恰是要付满整份预算的那一种。
 *
 * **不必等的判据一律走 {@link noLongerPending}**，三条出路只此一处。
 */
export async function awaitTerminal(
  store: WorkStore,
  targets: readonly TerminalWaitTarget[],
  options: TerminalWaitOptions = {},
): Promise<boolean> {
  const now = options.now ?? ((): number => Date.now());
  const tick =
    options.tick ??
    ((waitMs: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, waitMs)));
  const deadline = now() + (options.budgetMs ?? DEFAULT_TERMINAL_BUDGET_MS);
  let wait = TICK_MS;
  for (;;) {
    const index: Index = new Map((await store.load()).map((item) => [item.id, item]));
    if (targets.every((target) => noLongerPending(index, target))) {
      return true;
    }
    // **预算判在读盘之后**：至少读一次，否则一个 0 预算的调用连"其实早就好了"都看不见。
    if (now() >= deadline) {
      return false;
    }
    await tick(wait);
    wait = Math.min(wait * 2, MAX_TICK_MS);
  }
}

// ── 挑一项 ────────────────────────────────────────────────────────────────

/** 这一项此刻自动派得出去吗。四道闸里的前三道全在这里（第四道是正文，见上）。 */
function dispatchable(
  index: Index,
  item: WorkItem,
  busy: ReadonlySet<MemberName>,
  roster: readonly MemberName[],
): MemberName | undefined {
  // **只推待办**：受阻说的是"这一项在等什么"，而条件满足时树自己会把它挪回待办
  // （`resumeBlocked`）。推一条受阻项等于替团长推翻他刚下的那个"先等等"（文件头）。
  if (item.status !== 'pending') {
    return undefined;
  }
  // 压着的项跳过。**它不是一道闸**——团长手动仍然推得动（文件头）。
  if (item.hold === true) {
    return undefined;
  }
  const member = memberParamsOf(item.assignee);
  if (member === undefined || !roster.includes(member) || busy.has(member)) {
    return undefined;
  }
  // 就绪、同层名额、审批三道一起问，且问的是写路径上真正拦它的那一份（文件头第 1 条）。
  return entryProblem(index, item) === undefined ? member : undefined;
}

/** 按树序取第一个派得出去的。树序即落盘顺序，同一份入参每次挑中的是同一项。 */
function pick(
  items: readonly WorkItem[],
  busy: ReadonlySet<MemberName>,
  roster: readonly MemberName[],
  skip: ReadonlySet<WorkId>,
): { readonly item: WorkItem; readonly member: MemberName } | undefined {
  const index: Index = new Map(items.map((item) => [item.id, item]));
  for (const item of items) {
    if (skip.has(item.id)) {
      continue;
    }
    const member = dispatchable(index, item, busy, roster);
    if (member !== undefined) {
      return { item, member };
    }
  }
  return undefined;
}

export interface AutoDispatchOptions {
  /** **包过派发层的那一份**（`workStoreFor`）。写进里面那份的话，没有任何人会被叫起来。 */
  readonly store: WorkStore;
  /** 本团的名单。**名单外的人不派**——那样的项在成员执行体那一侧只会当场抛。 */
  readonly roster: readonly MemberName[];
  /** 此刻还在飞的成员（文件头第 2 条）。 */
  readonly inFlight: () => readonly InFlightMember[];
  /**
   * 本次运行的中止信号。**给了它，中止到达之后这一趟就不再起新的人**（文件头第 5 条）。
   *
   * 不给即不判——判定的入口只此一处，缺席的后果是明确的：中止到达时这一趟照跑完。
   */
  readonly signal?: AbortSignal | undefined;
  /**
   * 挑中了、写下去、**却被树拒回来**时叫一声。
   *
   * **不给就是把它咽了**，而咽掉正是要修的那个形态：`pick` 用的索引（`store.load()`
   * 交出来的是**过滤过**的可见项）比写入那一刻真正裁决的那道闸窄一圈（`store.ts` 的
   * `applyBatch` 拿的是**未过滤**的全集），于是"挑选说就绪、写入说不行"是**可达的**
   * ——一次 `rescope` 把工作区级的项降回会话级之后，别的会话就再也看不见它，而闸门
   * 仍然看得见。那时用户端的现象是：待办不动、**一个字的提示都没有**。
   */
  readonly onRejected?:
    | ((item: WorkItem, rejection: { readonly code: string; readonly message: string }) => void)
    | undefined;
}

/**
 * 跑一遍自动派发，返回**真的被推进去的那些**。
 *
 * 循环到挑不出为止而不是只挑一项：同层标了 `parallelChildren` 时，两条同时就绪的活本来
 * 就该同时起来。**收敛靠的是 `claimed` 与 `attempted` 这两个集合**，一项最多被试一次、
 * 一个人一趟最多拿一件——不是靠"串行层里第二次挑选会被同层名额那道闸自己挡住"，
 * 那句话在 D4 之后已经不成立：自动派发只推带 `ref` 的成员项，而带 `ref` 的项
 * **完全退出层锁这个维度**，一条都走不到 `busySibling`。
 */
export async function autoDispatchReady(options: AutoDispatchOptions): Promise<readonly WorkId[]> {
  return withStoreLock(options.store, async () => {
    const dispatched: WorkId[] = [];
    const attempted = new Set<WorkId>();
    const claimed = new Set<MemberName>();
    for (;;) {
      /*
       * **每一轮都重问一次中止**（文件头第 5 条）。判在循环里而不是只判一次开头：
       * 一趟派发要发好几次 `apply`，用户按停完全可能落在两次之间，而这之后每多起
       * 一个人，`settleMembers` 就要多等一个墙钟上限。
       */
      if (options.signal?.aborted === true) {
        return dispatched;
      }
      const items = await options.store.load();
      const busy = new Set<MemberName>([
        ...options.inFlight().map((one) => one.member),
        ...claimed,
      ]);
      const picked = pick(items, busy, options.roster, attempted);
      if (picked === undefined) {
        return dispatched;
      }
      attempted.add(picked.item.id);
      claimed.add(picked.member);
      /*
       * **只改状态，一个字都不往正文里添**（文件头第 4 条）。团长写下的 `detail`
       * 就是用户在团队看板上读到的那段话，自动派发往里塞机器指令等于替他改口。
       */
      const result = await options.store.apply([
        {
          kind: 'update',
          id: picked.item.id,
          status: 'in_progress',
          ifStatus: picked.item.status,
          ifAssignee: picked.item.assignee,
          ifLifecycleId: picked.item.lifecycleId ?? null,
          ifAttempt: picked.item.attempt ?? null,
          // `undefined` 不能直接传：在条件字段上它表示“不校验”，`null` 才表示扫描时缺席。
          ifHold: picked.item.hold === undefined ? null : picked.item.hold,
        },
      ]);
      if (result.ok) {
        dispatched.push(picked.item.id);
      } else if (result.code !== 'stale-write') {
        options.onRejected?.(picked.item, { code: result.code, message: result.message });
      }
    }
  });
}
