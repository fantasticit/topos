/**
 * **这一项挂在哪儿**——建项时挂上去，更新时挪地方，两条路共用的那一份判据。
 *
 * 从 `tree.ts` 里分出来是行数逼出来的，但这条线本来就该在：`tree.ts` 剩下的部分管的是
 * 结构与状态机，`gates.ts` 管"此刻能不能开工"，`terminal.ts` 管一棵子树，`depends.ts`
 * 管依赖那张图，而本模块只回答一个问题——**这一项挂在那个父项下面，合不合法**。
 *
 * ## 为什么建项与移动必须共用一份
 *
 * 四条判据（自挂自身 / 父项不存在 / 作用域越界 / 终态父项）加一次成环检测，两处各写一遍
 * 的话，漏判任何一条都会长出一条暗道：「先建对，再挪过去」。暗道不会有任何一处报错，
 * 而这棵树是要被重放、被审计的账。
 *
 * ## 移动这条路是补上的，不是新造的
 *
 * 根层恒为串行且没有开关能放宽（`gates.ts` 第 1 条），而 `parallelChildren` 按契约挂在
 * **父项**上。两条合起来意味着"让几个根层的项并行"的**唯一**出路是把它们挪到同一个父项
 * 下面——而那个操作此前不存在。用户实测走的是：取消三项 → 用同样的标识重建 → 撞
 * `duplicate-id` → 换标识 → 层级还是不对 → 再来一轮，最后归因为自己操作失误。
 * 不是操作失误：一条规则只留下一条出路时，那条出路必须存在。
 */
import { closeParallelProblem, relocateProblem } from './gates.js';
import { widerThan } from './depends.js';
import { parentTerminalProblem } from './terminal.js';
import type {
  WorkApplyResult,
  WorkId,
  WorkItem,
  WorkOperation,
  WorkRejectionCode,
} from './types.js';

type Index = ReadonlyMap<WorkId, WorkItem>;

function reject(code: WorkRejectionCode, message: string): WorkApplyResult {
  return { ok: false, code, message };
}

/** 从某一项沿 `parentId` 上溯，重复访问即成环。集合自身带环时也在这里被拦下，不会死循环。 */
function hasCycle(index: Index, startId: WorkId): boolean {
  const seen = new Set<WorkId>([startId]);
  let cursor = index.get(startId)?.parentId;
  while (cursor !== undefined) {
    if (seen.has(cursor)) {
      return true;
    }
    seen.add(cursor);
    cursor = index.get(cursor)?.parentId;
  }
  return false;
}

/**
 * **这一项挂在它那个父项下面合不合法。** 建项与移动共用。
 *
 * `entry` 传的是**改之后**的那一份（`parentId` 已经是新值）：成环要看新的指向。
 * 成环那一条尤其是移动才真正用得上的——建项时新项没有后代，环只可能是自挂自身；
 * 移动时两端都是既有的项，把一棵子树的根挪进它自己的后代里才是它要拦的形状。
 */
export function parentProblem(
  index: Index,
  entry: WorkItem,
  action: string,
): WorkApplyResult | undefined {
  if (entry.parentId === undefined) {
    return undefined;
  }
  // 自挂自身先按成环报：报"父项不存在"会把调用方引去建一个叫同一个名字的父项，
  // 而那个父项就是它自己。
  if (entry.parentId === entry.id) {
    return reject('cycle', `工作项 ${entry.id} 不能挂在自己下面`);
  }
  const parent = index.get(entry.parentId);
  if (parent === undefined) {
    return reject('parent-missing', `父项 ${entry.parentId} 不存在`);
  }
  if (widerThan(entry.scope, parent.scope)) {
    return reject(
      'scope-mismatch',
      `子项 ${entry.id} 的作用域 ${entry.scope} 比父项 ${parent.id} 的 ${parent.scope} 更宽`,
    );
  }
  /*
   * 「终态项不得有非终态后代」的第二、第三个入口。写成不变量而不是一条级联规则，
   * 三个入口才守得住同一件事——只堵"父项进终态"那一个口子的话，绕过去只需要换个顺序：
   * 先把父项 done，再在它下面建一个待办，或者把一个待办项挪进去。
   */
  const terminalParent = parentTerminalProblem(parent, entry, action);
  if (terminalParent !== undefined) {
    return terminalParent;
  }
  const next = new Map(index);
  next.set(entry.id, entry);
  return hasCycle(next, entry.id)
    ? reject('cycle', `把 ${entry.id} 挂在 ${entry.parentId} 下会形成环`)
    : undefined;
}

/**
 * 这次更新之后，这一项挂在谁下面。
 *
 * 三态在这里落地：`undefined` = 不动层级（沿用旧值），`null` = 挪回根层，标识 = 挪过去。
 * **导出**是因为 `tree.ts` 那一侧的闸门也要拿它去问"新层里现在有谁"——各算一遍的话，
 * 两处对"挪到哪儿"给出不同答案，而那正是本模块要消灭的那种缝。
 */
export function nextParentIdOf(
  current: WorkItem,
  op: Extract<WorkOperation, { kind: 'update' }>,
): WorkId | undefined {
  if (op.parentId === undefined) {
    return current.parentId;
  }
  return op.parentId === null ? undefined : op.parentId;
}

/**
 * 一次更新里**改层级**那一半要过的闸。两件事，各自独立：
 *
 *  - **挪到别处**（`op.parentId` 给了值）：结构合法性走 {@link parentProblem}——与建项
 *    同一份判据；再加同层名额（`relocateProblem`），否则把一个正在跑的项挪进一个已经
 *    有人在跑的层，就是一条绕过 `layer-busy` 的暗道。
 *  - **关掉这一层的并行**（`parallelChildren` 从真改成假）：那一层此刻有两项以上在跑
 *    的话，落地即矛盾。**只在真的关掉时判**：从假到假、或压根没给这个键，都不是一次
 *    收紧决定，判了只会让一次改标题的更新被莫名其妙地拒掉。
 *
 * ## `nextStatus` 为什么必须传进来
 *
 * 独立评审实测出来的洞：这里此前拿的是 `{ ...current, parentId }`——**状态是旧的**。
 * 于是一次 `{ parentId, status: 'in_progress' }` 的组合调用里，`relocateProblem` 看到
 * `pending` 当场放行；而随后 `tree.ts` 那一侧的 `entryProblem` 拿的又是**旧 `parentId`**，
 * 判的是它正要离开的那一层。两道闸各看半个事实，落地就是同层两个 `in_progress`
 * ——**而这恰恰是 `relocateProblem` 存在的唯一理由**。
 *
 * 这道闸判的是「落地之后这一层会不会有两个在跑」，所以要的是**新**状态。它与
 * `entryProblem` 要的那一份**不同**（那边的审批必须按旧值判），两份事实各有各的对，
 * 合成一份就必然有一边是错的。
 *
 * ## 这个不对称还剩一条边，如实记着
 *
 * `entryProblem` 整个被 `tree.ts` 里那个 `status === 'in_progress' && current.status !==
 * 'in_progress'` 的条件挡在外面。于是对一个**已经在跑**的项，一次纯移动
 * （`{ parentId }`，不改状态）不判必经、也不判依赖——它挪进一个有未完成必经前置的层，
 * 照样在跑。同层名额跟着移动走了（就是本函数），必经与依赖没有。
 *
 * 净效果：**同一个终局，"先 start 再 move" 放行、"先 move 再 start" 被拒**。这可能是
 * 对的（它已经开工了，此刻拦下来救不回任何东西，与本文件"闸门只在进入那一刻判"同源），
 * 但差别落在**调用顺序**上这件事本身没人写过——独立评审实跑出来的。要改的话，改的是
 * `entryProblem` 的触发条件，不是这里。
 */
export function relocationProblem(
  index: Index,
  current: WorkItem,
  op: Extract<WorkOperation, { kind: 'update' }>,
  nextStatus: WorkItem['status'],
): WorkApplyResult | undefined {
  if (op.parallelChildren === false && current.parallelChildren === true) {
    const closing = closeParallelProblem(index, current);
    if (closing !== undefined) {
      return closing;
    }
  }
  // `undefined` = 这次不动层级；`null` = 挪回根层。两者必须分得开，混为一谈的话，
  // 一次改标题的更新会顺手把这一项甩回根层。
  if (op.parentId === undefined) {
    return undefined;
  }
  const parentId = nextParentIdOf(current, op);
  const moved: WorkItem = { ...current, parentId, status: nextStatus };
  return parentProblem(index, moved, '移动到此') ?? relocateProblem(index, moved, parentId);
}
