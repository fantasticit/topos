/**
 * 进入进行中 / 直接置为完成这一刻要过的**闸门**。
 *
 * 从 `tree.ts` 里分出来是行数逼出来的，但这条线本来就该在：这里的闸门看的是**这一项
 * 此刻能不能开工**（同层谁占着名额、同层谁排在谁前面、声明的前置完成没有、开工前问过人
 * 没有），而 `tree.ts` 剩下的部分管的是结构与状态机，`terminal.ts` 管的是一棵子树，
 * `depends.ts` 管的是依赖那张图。四种视野各自成篇。
 *
 * 四道里有三道看**一层**，依赖那道看的是**跨层的声明**：判据不在本文件里重写一份，
 * 一律问 `depends.ts` 的 `readyOf`——闸门与就绪判据必须是同一份，两份的那天会出现
 * 「闸门说不行、调度器说就绪」这种没人解释得清的死循环。
 *
 * 三条本模块自己裁决的规矩：
 *
 *  1. **根层恒为串行，且没有开关能放宽它。** `parallelChildren` 按契约挂在**父项**上
 *     （层 = 同一父项下的兄弟），而根层没有父项。给根层造一个"虚根配置"是错的：那是一个
 *     没有对应数据的开关，落不了盘、同步不到端上、也没人能审计它当时是开是关。
 *
 *  2. **只有 `in_progress` 占名额。** 受阻项与终态项都不占：受阻的全部意义就是它让开了
 *     位置，好让别的项推进；若受阻仍占名额，模型的唯一出路是把它改成终态，那才是真的丢状态。
 *
 *  3. **闸门只在进入那一刻判。** 一个已经在跑的项不该因为一次改标题的更新被追认成非法，
 *     拒绝那次更新救不回任何东西，只会让标题改不动。
 */
import { readyOf } from './depends.js';
import { blocksAsRequired } from './terminal.js';
import type { WorkApplyResult, WorkId, WorkItem, WorkRejectionCode } from './types.js';

type Index = ReadonlyMap<WorkId, WorkItem>;

function reject(code: WorkRejectionCode, message: string): WorkApplyResult {
  return { ok: false, code, message };
}

/** 挡人的那一项要**机器可读地**透出去，不能只写进 message（`depends.ts` 第 3 条同规矩）。 */
function rejectAt(
  code: WorkRejectionCode,
  message: string,
  conflictingId: WorkId,
): WorkApplyResult {
  return { ok: false, code, message, details: { conflictingId } };
}

// ── 同层名额 ──────────────────────────────────────────────────────────────

function parallelAllowed(index: Index, parentId: WorkId | undefined): boolean {
  // 根层（无父项）取不到标记，因此恒为串行——见文件头第 1 条。
  return parentId !== undefined && index.get(parentId)?.parallelChildren === true;
}

/**
 * 找出同层正占着"进行中"名额的那一项。
 *
 * 返回的是**项**而不是布尔：拒绝理由里必须指名道姓说清是谁占着，只说一句"忙"的话，
 * 模型没有任何线索该去推进谁，只会对同一项原地重试直到把步数耗光。
 * 遍历顺序即入参顺序（`Map` 保序），因此同一份入参报出来的占位者是确定的。
 *
 * 不需要把"自己"排除在候选之外：更新路径只在自己**尚未**进行中时才问这个问题，
 * 建项路径上自己还不在索引里。写一个排除条件反而是一行永远为真、也就永远测不到的代码。
 */
function busySibling(index: Index, parentId: WorkId | undefined): WorkItem | undefined {
  if (parallelAllowed(index, parentId)) {
    return undefined;
  }
  return runningIn(index, parentId)[0];
}

/**
 * 某一层此刻正在跑的那些项。**它不问这一层放没放开并行**——三个调用方要的答案不同：
 * 进入那一刻问的是"有没有人占着位置"（放开了就没人占），而关掉并行那一刻问的是
 * "关掉之后会不会当场矛盾"，那时并行还开着，一个带并行判定的取法恒答"没人"。
 */
function runningIn(index: Index, parentId: WorkId | undefined): readonly WorkItem[] {
  const running: WorkItem[] = [];
  for (const entry of index.values()) {
    if (entry.parentId === parentId && entry.status === 'in_progress') {
      running.push(entry);
    }
  }
  return running;
}

function busyMessage(busy: WorkItem): string {
  return `同层已有进行中的工作项 ${busy.id}（${busy.title}），且该层未标记可并行；先把 ${busy.id} 推进到终态或受阻，或在父项上标记 parallelChildren`;
}

/**
 * **挪进一层**这一刻的同层名额。
 *
 * 与 {@link entryProblem} 分开而不是复用它：那一个问的是"这一项此刻能不能开工"，
 * 四道闸门里有三道（必经、依赖、审批）判的是**时序与授权**，与它挂在哪一层无关——
 * 一次移动不该因为前置还没做完而被拒，那两件事不相干。这里只问一件事：落地之后
 * 那一层会不会有两个在跑的项。
 *
 * **不判的话，移动就是一条绕过 `layer-busy` 的暗道**：把一个正在跑的项挪进一个已经
 * 有人在跑的层，落地即违反"同层单一进行中"，而从工具到存储没有任何一处会报错。
 *
 * `moving` 自己排除在候选之外：挪到它已经在的那一层是一次空操作，不该被自己挡下。
 */
export function relocateProblem(
  index: Index,
  moving: WorkItem,
  parentId: WorkId | undefined,
): WorkApplyResult | undefined {
  if (moving.status !== 'in_progress' || parallelAllowed(index, parentId)) {
    return undefined;
  }
  const busy = runningIn(index, parentId).find((entry) => entry.id !== moving.id);
  return busy === undefined ? undefined : reject('layer-busy', busyMessage(busy));
}

/**
 * **关掉一层的并行**这一刻要过的闸。
 *
 * 那一层已经有两项以上在跑时拒绝：落地之后它当场就与"同层只能有一项进行中"矛盾。
 * 这**不是**本文件第 3 条（"闸门只在进入那一刻判"）能豁免的——那一条说的是别去追认
 * 既有状态，不是允许一次新的更新去制造矛盾。
 *
 * 出路要说得出口，且要指名道姓：只说一句"关不了"的话，调用方不知道该去推进谁。
 */
export function closeParallelProblem(index: Index, parent: WorkItem): WorkApplyResult | undefined {
  const running = runningIn(index, parent.id);
  if (running.length < 2) {
    return undefined;
  }
  const named = running.map((entry) => entry.id).join('、');
  return reject(
    'layer-busy',
    `${parent.id}（${parent.title}）下面此刻有 ${running.length} 项在进行中（${named}），` +
      '关掉并行会让这一层当场违反「同层只能有一项进行中」；' +
      '先把其中多余的推进到终态或受阻，只剩一项时再关。',
  );
}

// ── 流程标记的强制 ────────────────────────────────────────────────────────

/** 同层排在前面的必经项尚未完成。 */
export const REQUIRED_PENDING_CODE: WorkRejectionCode = 'required-pending';
/** 该项标记为需审批，而树上没有一条已登记的待审批记录。 */
export const APPROVAL_REQUIRED_CODE: WorkRejectionCode = 'approval-required';

/**
 * 找出挡在这一项前面、尚未完成的必经兄弟。
 *
 * 「后继」= **同层中排在它之后的兄弟**，树序即落盘顺序（流程模板的步骤顺序原样落成这个
 * 顺序，`workflow/types.ts` 的 `steps` 同样以数组顺序表达先后）。判据是必经项**是否
 * `done`**：`failed` / `cancelled` 同样挡住后继——"必经"说的是"必须完成"，不是"必须
 * 收尾"；`blocked` 更是如此，受阻让出的是该层的名额，不是这条约束。
 *
 * 扫到自己就停，于是只有排在前面的兄弟算前驱：一个必经项不会挡住它自己，也不会被排在
 * 它后面的必经项挡住。建项路径上自己还不在索引里，整层都算前驱——新项落在末尾。
 */
function requiredBlocker(index: Index, entry: WorkItem): WorkItem | undefined {
  for (const sibling of index.values()) {
    if (sibling.id === entry.id) {
      break;
    }
    // 被豁免过的必经项不再挡人（`blocksAsRequired`），但**它的 `required` 一个字没改**：
    // 抹掉的话，事后只看得到"这一步本来就不必经"，看不到"这里有一条硬约束被豁免过"。
    if (
      sibling.parentId === entry.parentId &&
      blocksAsRequired(sibling) &&
      sibling.status !== 'done'
    ) {
      return sibling;
    }
  }
  return undefined;
}

function requiredMessage(blocker: WorkItem, id: WorkId, action: string): string {
  return `同层必经的工作项 ${blocker.id}（${blocker.title}）当前是 ${blocker.status} 而不是 done，作为其后继的 ${id} 不能${action}；先把 ${blocker.id} 完成（终态项需先 reopen），或对它提交一次 waive required`;
}

/**
 * 必经这一道闸门。**它管两个状态：进入进行中，与直接置为完成。**
 *
 * 只管前者的话，跳过一个必经步只需要一次 `pending → done`——`[必经]` 在用户心里是
 * "不能跳"，不是"不能并行开始"。
 *
 * 而它**不管放弃（`failed` / `cancelled`）与等待（`blocked`）**，这不是宽容，是防死锁：
 * 终态不变量的级联收尾正是以取消后继的形式发生，必经若连取消也挡，级联整批被拒、
 * 父项永远收不了尾，两条规则互相锁死。
 */
export function requiredProblem(
  index: Index,
  entry: WorkItem,
  action: string,
): WorkApplyResult | undefined {
  const blocker = requiredBlocker(index, entry);
  return blocker === undefined
    ? undefined
    : reject(REQUIRED_PENDING_CODE, requiredMessage(blocker, entry.id, action));
}

// ── 依赖声明的强制 ────────────────────────────────────────────────────────

function dependencyMessage(entry: WorkItem, depId: WorkId, blocker: WorkItem | undefined): string {
  // 前置解析不到时说清"解析不到"，不谎称它是某个状态：出路完全不同（一个是去完成它，
  // 一个是去把它建出来或改掉这个标识）。
  const state = blocker === undefined ? '在树上解析不到' : `当前是 ${blocker.status} 而不是 done`;
  return `工作项 ${entry.id}（${entry.title}）声明的前置 ${depId} ${state}，因而它还不能进入进行中；先把 ${depId} 完成（终态项需先 reopen），或对 ${depId} 提交一次 waive awaiting-dependency`;
}

/**
 * 依赖这一道闸门：**前置没全 `done` 就不许进进行中**。
 *
 * 没有这道闸，`dependsOn` 只是装饰——声明得下、查得到、界面上画得出，而一次
 * `update status=in_progress` 照样把活派出去。判据与豁免都在 `depends.ts` 的 `readyOf`，
 * 与就绪判据**同一份**（它本来就是同一个函数）：两份判据的那天，会出现"闸门说不行、
 * 调度器说就绪"这种没人解释得清的死循环。
 *
 * 它**只管进入进行中这一刻**，与本文件第 3 条一致：一个已经在跑的项不该因为一次改标题
 * 的更新被追认成非法。
 */
export function unmetDependencyProblem(index: Index, entry: WorkItem): WorkApplyResult | undefined {
  const readiness = readyOf(index, entry);
  if (readiness.ready) {
    return undefined;
  }
  const depId = readiness.waitingFor;
  return rejectAt(REQUIRED_PENDING_CODE, dependencyMessage(entry, depId, index.get(depId)), depId);
}

/**
 * 这一项此刻进入进行中，是否还欠一次审批。
 *
 * **唯一放行的入口是一条已登记的 `awaiting-approval` 受阻**。审批本身是异步的，纯函数
 * 做不了——真做了就得在这里 await 一个应答通道，本模块也就不再是纯函数，而"同一份入参
 * 两次结论相同"这条性质是整棵树可重放的前提。纯函数能强制的是**留痕**：开工之前树上
 * 必须已经有一条"在等哪次审批"的结构化记录，于是"这一项问过没有"事后查得出来，宿主
 * 拿到裁决时也知道该恢复哪一项。问与答本身在 `work/approval.ts`。
 */
export function approvalMissing(entry: WorkItem): boolean {
  if (entry.needsApproval !== true) {
    return false;
  }
  return !(entry.status === 'blocked' && entry.blockReason?.kind === 'awaiting-approval');
}

function approvalMessage(entry: WorkItem): string {
  return `工作项 ${entry.id}（${entry.title}）标记为需审批，进入进行中前必须先取得审批：把它置为受阻并附 awaiting-approval 原因以登记这次审批，获准后再进入进行中`;
}

/**
 * **直接置为完成**这一刻要过的闸门。与 {@link entryProblem} 对称：那一个管"进入进行中"，
 * 这一个管"跳过中间直接收尾"。
 *
 * ## 为什么依赖也要管这一档
 *
 * 只管"进入进行中"的话，跳过一个前置只需要一次 `pending → done`——而必经那条
 * （{@link requiredProblem}）**两个状态都管**，同一个仓库里两条同类约束就在这一点上给出
 * 了两个答案。
 *
 * 更硬的理由不是对齐：一项声明了要等 t1，而 t1 还没完就把它记成 `done`，**是在断言一件
 * 假话**——它的输入根本不存在。工作项树是要被重放、被审计的账，一条假的终态比一条被挡下
 * 的操作贵得多。
 *
 * ## 为什么只有 `done` 走这里
 *
 * `failed` / `cancelled` 不在此列，理由与 {@link requiredProblem} 那条一字不差：终态不变量
 * 的级联收尾正是以取消后继的形式发生，连取消也挡的话级联整批被拒、父项永远收不了尾。
 */
export function settleProblem(index: Index, entry: WorkItem): WorkApplyResult | undefined {
  const blocked = requiredProblem(index, entry, '直接置为完成');
  if (blocked !== undefined) {
    return blocked;
  }
  return unmetDependencyProblem(index, entry);
}

/**
 * 进入进行中这一刻要过的**四道**闸门，两条路径（建项 / 更新）共用一份。
 *
 * `entry` 传的是**进入之前**的那一份：受阻原因、当前状态都按旧值判，因为"它是不是刚从
 * 一条已登记的审批上被放行"只有旧值答得出来。
 *
 * **层级那一半要的却是新值**：`tree.ts` 的 `applyUpdate` 传下来的是
 * `{ ...current, parentId: 下一个 }`——同层名额与必经判的都得是它**将要进入**的那一层。
 * 两份事实各有各的对，合成一份必然有一边是错的（`relocate.ts` 那段写着完整的推导）。
 */
export function entryProblem(index: Index, entry: WorkItem): WorkApplyResult | undefined {
  const busy = busySibling(index, entry.parentId);
  if (busy !== undefined) {
    return reject('layer-busy', busyMessage(busy));
  }
  // 必经排在并行之后判：`[并行]` 放宽的是"这一层能不能同时开几个"，不是"这一步做完没有"。
  // 让并行盖过必经，必经就在每个并行层里静默失效了。
  const blocked = requiredProblem(index, entry, '进入进行中');
  if (blocked !== undefined) {
    return blocked;
  }
  // 依赖排在必经之后：两条都是"轮不到你"，而必经看的是**同层**、依赖看的是**跨层的声明**。
  // 先报同层那条，模型改道时手边的信息更完整（它正在推进的就是这一层）。
  const unmet = unmetDependencyProblem(index, entry);
  if (unmet !== undefined) {
    return unmet;
  }
  return approvalMissing(entry)
    ? reject(APPROVAL_REQUIRED_CODE, approvalMessage(entry))
    : undefined;
}
