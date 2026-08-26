/**
 * **自动派发**：一位成员收场之后，把前置已经齐了的下一项推到进行中。
 *
 * ## 要写的只有一句话
 *
 * 派发这件事本身早就有了——`@topos/plugin-work` 的 `dispatchingWorkStore` 做到「任何项
 * **进入** `in_progress` 就交给执行体」，级联与失败出口它也裁决好了。所以本模块真正干的
 * 只有一件事：**挑一个就绪项，把它 `update` 成 `in_progress`**。起进程、掐进程、
 * 「写成功但起失败怎么办」一律不在这里。
 *
 * ## 四道闸，每一道都指向一个具体的坏结局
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
 *     这段决策整个在锁外面，两个并发的派发点会各自挑中同一项。锁按**存储实例**索引
 *     （`workStoreFor` 按运行记一份，同一次运行里谁问都是它），因此同一棵树上的决策彼此
 *     互斥。**如实说边界**：跨运行 / 跨会话各有自己的存储实例，那一层由 `apply` 的原子性
 *     与闸门兜底——最坏是一次派发落空，不是两个成员抢到同一项。
 *
 *  4. **派发正文里指明去读哪个 topic。** 黑板是纯拉取的：没有这一句，被派的成员根本不
 *     知道前置的结论写在哪儿，而它除团章与这段任务说明之外查不到任何东西。
 *     （被拒的是"点对点的内容管道"，不是"唤醒"——这一句的成本是零。）
 *
 * ## 一条本模块自己的裁决：**只推有 `dependsOn` 声明的项**
 *
 * 一个没声明前置的待办项恒为"就绪"。把它也自动推出去，等于**替团长做了他还没做的编排
 * 决定**——他可能正打算改指派、改细节，或者根本就是在等用户拍板。而 `dependsOn` 是团长
 * 自己写下的一句「这几项完了就该轮到它」，自动派发只是**兑现一句已经存在的声明**，
 * 不是发明一个意图。团长的显式派发因此始终优先，也始终改得动。
 */
import { entryProblem, type WorkId, type WorkItem, type WorkStore } from '@topos/plugin-work';
import { isTerminalStatus } from '@topos/plugin-work';

import type { InFlightMember } from './member-registry.js';
import { memberParamsOf, type MemberName } from './types.js';

type Index = ReadonlyMap<WorkId, WorkItem>;

/** 轮询间隔。**只当 tick 用**，不是"睡一会儿再断言"。 */
const TICK_MS = 5;

/** 等终态写回的默认轮数上限（约 2 秒）。到点仍未落盘就不再等，见 {@link awaitTerminal}。 */
const DEFAULT_TERMINAL_ATTEMPTS = 400;

// ── 临界区 ────────────────────────────────────────────────────────────────

/**
 * 按**存储实例**索引的互斥锁（文件头第 3 条）。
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

export interface TerminalWaitOptions {
  readonly attempts?: number | undefined;
  /** 一次轮询间隔。用例注入它来把等待变成确定的东西。 */
  readonly tick?: (() => Promise<void>) | undefined;
}

/**
 * 等到这几项在**树上**真的落了终态。
 *
 * ## 为什么必须等
 *
 * 名册上那条记录被划掉（`ticket.settle`）是成员 `finally` 的**最后一句**，而工作项终态
 * 写回还要再过一次 `.then` + 一次 `store.load()`（宿主的 `settleMember`）。也就是说
 * 认领源醒来那一刻，刚收场那一项在树上**仍然是 `in_progress`**——此时去算它的后继，
 * 得到的永远是"还不就绪"，于是自动派发**每一次都恰好落空**，且没有任何一处会报错。
 *
 * ## 为什么等不到也照样往下走
 *
 * 这次等待是一次**优化**，不是安全前提：闸门（`entryProblem`）在写入那一刻仍然拦着，
 * 前置没落 `done` 就一项都派不出去。等不到时继续跑一遍派发，是因为**这一轮可能还有别的
 * 项早就就绪了**（上一次收场时同层正忙）；直接返回等于把那些一起丢掉。
 *
 * 解析不到的标识**当作不必等**：一条不在树上的记录（名册被直接 `begin` 出来、项已被
 * 移除）永远等不到终态，为它耗完整个预算只会把每一次收场都拖慢。
 */
export async function awaitTerminal(
  store: WorkStore,
  ids: readonly WorkId[],
  options: TerminalWaitOptions = {},
): Promise<boolean> {
  const attempts = options.attempts ?? DEFAULT_TERMINAL_ATTEMPTS;
  const tick =
    options.tick ?? ((): Promise<void> => new Promise((resolve) => setTimeout(resolve, TICK_MS)));
  for (let round = 0; round < attempts; round += 1) {
    const index: Index = new Map((await store.load()).map((item) => [item.id, item]));
    const settled = ids.every((id) => {
      const found = index.get(id);
      return found === undefined || isTerminalStatus(found.status);
    });
    if (settled) {
      return true;
    }
    await tick();
  }
  return false;
}

// ── 派发正文 ──────────────────────────────────────────────────────────────

/**
 * 「前置的结论在黑板上」这句话的**唯一措辞**。
 *
 * 单独立成常量是为了它能被**逐字**判重：同一项被重开之后再自动派一次，正文不该多长
 * 出一段一模一样的话（`detailWith`）。
 */
export const DEPENDENCY_BRIEFING_MARK = '前置已完成，结论已在黑板上';

/** 派发正文里那一句。**指明去读哪个 topic**，否则被派的成员不知道结论写在哪儿。 */
export function dependencyBriefing(deps: readonly WorkId[]): string {
  const topics = deps.map((id) => `topic=${id}`).join('、');
  return (
    `${DEPENDENCY_BRIEFING_MARK}：${deps.join('、')}。` +
    `开始之前先用 blackboard_read 按 ${topics} 把结论取回来，再着手这一项。`
  );
}

/**
 * 把那句话接到原有说明后面。**接不是换**：标题与 `detail` 是成员收到的全部指令，
 * 覆盖掉等于把团长交代的事整段抹了。
 */
function detailWith(item: WorkItem, briefing: string): string {
  const detail = item.detail ?? '';
  if (detail.includes(briefing)) {
    return detail;
  }
  return detail === '' ? briefing : `${detail}\n\n${briefing}`;
}

// ── 挑一项 ────────────────────────────────────────────────────────────────

/** 这一项此刻自动派得出去吗。四道闸里的前三道全在这里（第四道是正文，见上）。 */
function dispatchable(
  index: Index,
  item: WorkItem,
  busy: ReadonlySet<MemberName>,
  roster: readonly MemberName[],
): MemberName | undefined {
  if (item.status !== 'pending' && item.status !== 'blocked') {
    return undefined;
  }
  // 没声明前置的项不自动推——那是团长还没做的编排决定，不是一句待兑现的声明（文件头）。
  if ((item.dependsOn ?? []).length === 0) {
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
}

/**
 * 跑一遍自动派发，返回**真的被推进去的那些**。
 *
 * 循环到挑不出为止而不是只挑一项：同层标了 `parallelChildren` 时，两条同时就绪的活本来
 * 就该同时起来；串行层里第二次挑选会被同层名额那道闸自己挡住，循环因此自然收敛。
 * `attempted` 保证一项最多被试一次——写入被拒（比如闸门在这一刻改了主意）不会变成死循环。
 */
export async function autoDispatchReady(options: AutoDispatchOptions): Promise<readonly WorkId[]> {
  return withStoreLock(options.store, async () => {
    const dispatched: WorkId[] = [];
    const attempted = new Set<WorkId>();
    const claimed = new Set<MemberName>();
    for (;;) {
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
      const result = await options.store.apply([
        {
          kind: 'update',
          id: picked.item.id,
          status: 'in_progress',
          detail: detailWith(picked.item, dependencyBriefing(picked.item.dependsOn ?? [])),
        },
      ]);
      if (result.ok) {
        dispatched.push(picked.item.id);
      }
    }
  });
}
