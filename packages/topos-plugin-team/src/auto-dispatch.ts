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
 *     （`rules/user-facing-copy.md` 禁令一）。同一个字符串没有两个读者的余地，
 *     所以两个读者各走各的通道：正文只留团长写下的话，机器指令只进模型请求。
 *     顺带补上一个缺口——团长**手动**推进一条有前置的项时，从前一个字都没有。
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
      /*
       * **只改状态，一个字都不往正文里添**（文件头第 4 条）。团长写下的 `detail`
       * 就是用户在团队看板上读到的那段话，自动派发往里塞机器指令等于替他改口。
       */
      const result = await options.store.apply([
        { kind: 'update', id: picked.item.id, status: 'in_progress' },
      ]);
      if (result.ok) {
        dispatched.push(picked.item.id);
      }
    }
  });
}
