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
 *
 *  4. **并发单位有两档，靠 `ExtensionAssignee.ref` 分流**（`topos-team-orchestration` D4）。
 *     同层单一进行中这条规矩是为**流程步骤**设计的——一层就是一串按顺序走的步骤，
 *     "谁占着这一层"因此是个说得通的问题。而一支**声明了实例身份**的执行者，它的约束
 *     是"这一位一次只做一件"，与那件活挂在哪一层毫无关系：调用方完全可以把三位的活
 *     挂在树的三个角落，也完全可以把同一位的两件活挂进同一层。
 *
 *     裁决是**双向**的：**带 `ref` 的项完全退出层锁这个维度——既不被层锁挡，也不占
 *     层锁的名额。** 只做单向（不被挡、仍占名额）是自相矛盾的：既然它的并发单位是人
 *     不是层，它就不该在层这个维度上留下任何痕迹。单向那一版实测出两个 bug，两条都
 *     写在 {@link runningIn} 上——一条是同一个问题在两处得到相反的答案，另一条是
 *     `self` 那一支的项在根层永久饿死。
 *
 *     **对称化的代价是零**：`ref` 只由声明了实例身份的执行者产出，因此在任何没有这类
 *     执行者的树上，那道过滤是字面意义的空操作——"非团队场景一个字不变"两种写法都
 *     满足，而不对称的那种额外买来上面两条。
 *
 *     **判据只有"这一栏有没有值"**：本包不认识 `ref` 的取值是什么（成员名、席位号、
 *     别的什么），也不该认识——那是执行者信封自己的事。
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

// ── 并发单位 ──────────────────────────────────────────────────────────────

/**
 * 这一项的执行者**实例身份**，没声明就是 `undefined`。
 *
 * **两档判据唯一的分流点**（文件头第 4 条）。判的是"这一栏有没有值"——取值是什么、
 * 它属于哪一支执行者，本包一无所知也不该知道。空串当作没声明：与投影那一侧
 * （`publish.ts` 的 `assigneeRef` 空串不写）是同一句话，两处判得不一样的话，
 * 线上看得见一位执行者、闸门这边看不见，而没有任何一处会报错。
 */
function assigneeRefOf(entry: WorkItem): string | undefined {
  if (entry.assignee.kind !== 'extension') {
    return undefined;
  }
  const ref = entry.assignee.ref;
  return ref === undefined || ref === '' ? undefined : ref;
}

/** 这一项受不受**层锁**约束。有实例身份的不受——它的并发单位是那一位，不是那一层。 */
function layerLocked(entry: WorkItem): boolean {
  return assigneeRefOf(entry) === undefined;
}

/**
 * 同一位执行者此刻正在跑的那一项。**不看层**（文件头第 4 条）。
 *
 * 与 {@link busySibling} 一样返回**项**而不是布尔：拒绝理由里要指名道姓说清那一位
 * 此刻正在做哪一件，只说一句"忙"的话，调用方不知道该去推进谁。
 *
 * 同样不需要把"自己"排除在外，理由与 {@link busySibling} 逐字相同：更新路径只在自己
 * 尚未进行中时才问这个问题，建项路径上自己还不在索引里。
 */
function busyPeer(index: Index, ref: string): WorkItem | undefined {
  for (const entry of index.values()) {
    if (entry.status === 'in_progress' && assigneeRefOf(entry) === ref) {
      return entry;
    }
  }
  return undefined;
}

function busyPeerMessage(ref: string, busy: WorkItem, entry: WorkItem): string {
  return `执行者「${ref}」此刻正在进行工作项 ${busy.id}（${busy.title}），同一位一次只承接一项，因此 ${entry.id} 还不能进入进行中；先把 ${busy.id} 推进到终态或受阻，或取消 ${entry.id} 后另建一项指派给别人`;
}

/**
 * **这一项此刻有没有人占着它要的那个名额。** 两档判据在这里合流（文件头第 4 条）。
 *
 * 有实例身份就问"这一位在不在跑别的"，没有就问原来那句"这一层有没有人占着"——
 * 而"这一层有没有人占着"数的同样只有受层锁约束的那些（`runningIn`），两档因此在
 * 层这个维度上严丝合缝：带 `ref` 的项既不问它，也不出现在它的答案里。
 */
function occupancyProblem(index: Index, entry: WorkItem): WorkApplyResult | undefined {
  const ref = assigneeRefOf(entry);
  if (ref !== undefined) {
    const busy = busyPeer(index, ref);
    return busy === undefined
      ? undefined
      : rejectAt('layer-busy', busyPeerMessage(ref, busy, entry), busy.id);
  }
  const busy = busySibling(index, entry.parentId);
  return busy === undefined ? undefined : reject('layer-busy', busyMessage(busy));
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
 * 某一层此刻正在跑、**且受层锁约束**的那些项。
 *
 * **它不问这一层放没放开并行**——三个调用方要的答案不同：进入那一刻问的是"有没有人
 * 占着位置"（放开了就没人占），而关掉并行那一刻问的是"关掉之后会不会当场矛盾"，
 * 那时并行还开着，一个带并行判定的取法恒答"没人"。
 *
 * **但三个调用方对"谁在这个维度上算数"必须给同一个答案**，所以那道过滤在这里、
 * 只此一处（文件头第 4 条）。分头过滤的下场实测过两个：
 *
 *  1. 关并行放行（"带 `ref` 的项不构成矛盾"）→ 紧接着同层普通项被拒，占位者正是
 *     刚被宣布不构成矛盾的那一项，而拒绝理由建议调用方去做**刚被允许撤销的那件事**；
 *  2. 调度器让带 `ref` 的项几乎恒有一个在根层跑着，于是 `self` 那一支的项在根层
 *     **永久饿死**——根层挂不上 `parallelChildren`，挪走会撞 `parent-missing`。
 */
function runningIn(index: Index, parentId: WorkId | undefined): readonly WorkItem[] {
  const running: WorkItem[] = [];
  for (const entry of index.values()) {
    if (entry.parentId === parentId && entry.status === 'in_progress' && layerLocked(entry)) {
      running.push(entry);
    }
  }
  return running;
}

/**
 * 被同层名额挡下来时该往哪走。**根层与非根层给的是两条不同的出路。**
 *
 * `parallelChildren` 按契约挂在**父项**上，而根层没有父项（文件头第 1 条）。在根层
 * 照着说"在父项上标记 `parallelChildren`"，是把调用方引向一条它走不通的路——它会去
 * 找那个开关、找不到、再试一遍。本仓已经为这个形状付过一次账（提示词曾要求模型给一个
 * 工具填它根本没有的入参，模型对着那句话空转了整整一轮）。
 *
 * 根层唯一真实的出路是 `relocate.ts` 文件头写下的那一条：把它们挪到同一个父项下面，
 * 再在那个父项上放开并行。**那条出路要把作用域一起说**：新建的父项缺省是会话级，而
 * `parentProblem` 有一道「子项的作用域不能比父项宽」的闸——不说的话，两个工作区级的项
 * 照着做会当场撞 `scope-mismatch`。那次拒绝是可恢复的（它指名道姓，第二次改得对），
 * 但一句话就省得掉的一轮，没有理由让调用方去撞。
 */
function busyMessage(busy: WorkItem): string {
  const head = `同层已有进行中的工作项 ${busy.id}（${busy.title}），且该层未标记可并行；先把 ${busy.id} 推进到终态或受阻`;
  return busy.parentId === undefined
    ? `${head}，或者把这两项都挪到同一个父项下面（更新时给 parentId）、再在那个父项上标记 parallelChildren——根层没有父项，parallelChildren 挂不上去；那个父项的作用域不能比它们窄`
    : `${head}，或在父项上标记 parallelChildren`;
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
 *
 * **有实例身份的项在这条路上恒不适用**（文件头第 4 条）：它的冲突集合是"同一位此刻
 * 在跑的那些"，与层无关，一次移动一个成员都不增减——落地之后不可能比落地之前更矛盾。
 * 判它只会拦下一次本来无害的移动，而那次拒绝救不回任何东西。
 */
export function relocateProblem(
  index: Index,
  moving: WorkItem,
  parentId: WorkId | undefined,
): WorkApplyResult | undefined {
  if (moving.status !== 'in_progress' || !layerLocked(moving) || parallelAllowed(index, parentId)) {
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
 *
 * **数的只有受层锁约束的那一半**，而那道过滤在 {@link runningIn} 里、三个调用方共用
 * 一份（文件头第 4 条）。在这里再滤一遍是上一版的写法，它买来的正是那两个 bug：
 * 同一个问题在两处得到两个答案。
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
  return `同层必经的工作项 ${blocker.id}（${blocker.title}）当前是 ${blocker.status} 而不是 done，作为其后继的 ${id} 不能${action}；先把 ${blocker.id} 完成（终态项先用 work_update 带 reopen=true 重开），或对它调 work_waive（constraint=required）`;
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
  return `工作项 ${entry.id}（${entry.title}）声明的前置 ${depId} ${state}，因而它还不能进入进行中；先把 ${depId} 完成（终态项先用 work_update 带 reopen=true 重开），或对 ${depId} 调 work_waive（constraint=awaiting-dependency）`;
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
 * 这一项此刻离开等待、走向进行中或完成，是否还欠一次审批。**审批这道闸的唯一判据。**
 *
 * **唯一放行的入口是一条已登记的 `awaiting-approval` 受阻**。审批本身是异步的，纯函数
 * 做不了——真做了就得在这里 await 一个应答通道，本模块也就不再是纯函数，而"同一份入参
 * 两次结论相同"这条性质是整棵树可重放的前提。纯函数能强制的是**留痕**：开工或收尾之前
 * 树上必须已经有一条"在等哪次审批"的结构化记录，于是"这一项问过没有"事后查得出来。
 * 问与答由模型经 `work_update` 走（`51-approval.md`），宿主侧没有另一条审批通道。
 *
 * 这里从前还有一个 `tree.ts` 的 `approvalNeededFor`（"动手之前先问一句要不要审批"），
 * 产线零调用者，且自己另算了一份"哪些跳变要审批"——那份恰好漏了 `pending → done`，
 * 和施加路径的漏洞是同一个形状。删了：判据只留这一个函数，两条闸路共用。
 */
export function approvalMissing(entry: WorkItem): boolean {
  if (entry.needsApproval !== true) {
    return false;
  }
  return !(entry.status === 'blocked' && entry.blockReason?.kind === 'awaiting-approval');
}

function approvalMessage(entry: WorkItem, action: string): string {
  return `工作项 ${entry.id}（${entry.title}）标记为需审批，${action}前要先登记审批：用 work_update 把它置为 blocked（blockReason=awaiting-approval:<审批标识>），向用户说明要审批什么，得到同意后再改为 in_progress 或 done`;
}

/**
 * 审批这一道闸门，两条闸路（进入进行中 / 直接置为完成）共用。
 *
 * `entry` 是**跳变之前**的那一份（建项路径上是新项本身）：放行与否只看它是不是正停在
 * 一条已登记的审批上。
 */
function approvalProblem(entry: WorkItem, action: string): WorkApplyResult | undefined {
  return approvalMissing(entry)
    ? reject(APPROVAL_REQUIRED_CODE, approvalMessage(entry, action))
    : undefined;
}

/**
 * 收尾那一档的审批：**从进行中收尾不判**——进入进行中那一刻已经过了这道闸（文件头
 * 第 3 条：已经在跑的项不被追认），否则执行体每一次收尾都会被这里挡下。其余来路
 * （待办、未登记审批的受阻、建项即完成）都没问过人，一律要先登记。
 */
function settleApprovalProblem(entry: WorkItem): WorkApplyResult | undefined {
  return entry.status === 'in_progress' ? undefined : approvalProblem(entry, '直接置为完成');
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
 * ## 审批也管这一档
 *
 * 只在进入进行中时查的话，需审批项一次 `pending → done` 就绕过了登记——`[需审批]` 在用户
 * 心里是"做之前要问我"，直接记成做完了比先开工更不该放行。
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
  return unmetDependencyProblem(index, entry) ?? settleApprovalProblem(entry);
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
  // 名额那一道**两档**（文件头第 4 条）：有实例身份的问"这一位在不在跑别的"，
  // 其余的问"这一层有没有人占着"。
  const occupied = occupancyProblem(index, entry);
  if (occupied !== undefined) {
    return occupied;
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
  return approvalProblem(entry, '进入进行中');
}
