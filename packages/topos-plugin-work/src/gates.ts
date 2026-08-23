/**
 * 进入进行中 / 直接置为完成这一刻要过的**闸门**。
 *
 * 从 `tree.ts` 里分出来是行数逼出来的，但这条线本来就该在：这里的三道闸门看的都是
 * **一层**（同层谁占着名额、同层谁排在谁前面、这一项开工前问过人没有），而 `tree.ts`
 * 剩下的部分管的是结构与状态机，`terminal.ts` 管的是一棵子树。三种视野各自成篇。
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
import { blocksAsRequired } from './terminal.js';
import type { WorkApplyResult, WorkId, WorkItem, WorkRejectionCode } from './types.js';

type Index = ReadonlyMap<WorkId, WorkItem>;

function reject(code: WorkRejectionCode, message: string): WorkApplyResult {
  return { ok: false, code, message };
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
  for (const entry of index.values()) {
    if (entry.parentId === parentId && entry.status === 'in_progress') {
      return entry;
    }
  }
  return undefined;
}

function busyMessage(busy: WorkItem): string {
  return `同层已有进行中的工作项 ${busy.id}（${busy.title}），且该层未标记可并行；先把 ${busy.id} 推进到终态或受阻，或在父项上标记 parallelChildren`;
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
 * 进入进行中这一刻要过的三道闸门，两条路径（建项 / 更新）共用一份。
 *
 * `entry` 传的是**进入之前**的那一份：受阻原因、当前状态都按旧值判，因为"它是不是刚从
 * 一条已登记的审批上被放行"只有旧值答得出来。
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
  return approvalMissing(entry)
    ? reject(APPROVAL_REQUIRED_CODE, approvalMessage(entry))
    : undefined;
}
