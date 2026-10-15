/**
 * 工作项树的不变量与状态机。
 *
 * **纯函数模块**：吃一份工作项集合与一次操作，吐一份新集合或一条拒绝理由。它不认识存储、
 * 不认识事件总线、不碰任何 I/O——落盘是 `work/store.ts` 的事。这条分界不是洁癖：
 * 不变量一旦长在写路径里，就只能靠"每个写入点都记得调一次"来维持，而漏调不会有任何
 * 地方报错，树会安静地长出两个同时进行中的兄弟。
 *
 * 规则按视野切成三个文件，`applyWorkOperation` 仍是**唯一入口**：
 *
 *  - 本文件：结构（父项、环、作用域）与状态机，以及把上面两者组装进每一种操作；
 *  - `gates.ts`：看**一层**的闸门——同层名额、同层必经前驱、开工前的审批；
 *  - `terminal.ts`：看**一棵子树**的不变量——终态项不得有非终态后代，以及豁免。
 *
 * 几条本模块自己裁决的规矩，理由写在这里，改之前先读：
 *
 *  1. **`reopen` 落到 `pending`，不落到 `in_progress`。** 重开只取消"终结"这一个决定；
 *     要不要立刻占住该层名额是另一个决定，交给随后的 `update`。这样 `layer-busy` 只有一处
 *     判定，不会出现两条路径判得不一致的裂缝。
 *
 *  2. **离开受阻时原因由本模块清掉**，不指望调用方每次都记得传 `null`。留着一条过期的
 *     受阻原因，下游的自动恢复会据它把一个早已完成的项"恢复"回待办。级联收尾走的是同一条
 *     纪律（`terminal.ts` 的 `cascadeCancel`）。
 *
 *  3. **闸门只在"进入"那一刻判。** 一个已经在跑的项不该因为一次改标题的更新被追认成非法，
 *     拒绝那次更新救不回任何东西，只会让标题改不动。必经那一道额外覆盖"直接置为完成"，
 *     但**不覆盖放弃与等待**——理由（防死锁）写在 `gates.ts` 的 `requiredProblem` 上。
 *
 *  4. **级联在这里、在一次操作内部完成，不外泄到写路径。** 让调用方"记得补跑那一批"的话，
 *     漏跑不会有任何地方报错，而盘上会留下一个终态项带着一群活后代的状态。
 */
import { dependentScopeProblem, dependsProblem, readyOf, widerThan } from './depends.js';
import { createdAttemptOf, enteredAttemptOf } from './attempt.js';
import { nextParentIdOf, parentProblem, relocationProblem } from './relocate.js';
import {
  APPROVAL_REQUIRED_CODE,
  REQUIRED_PENDING_CODE,
  approvalMissing,
  entryProblem,
  settleProblem,
} from './gates.js';
import { findBlockedBy, resumeMove } from './resume.js';
import {
  cascadeCancel,
  completionProblem,
  isTerminalStatus,
  isWaivable,
  openDescendantsOf,
  parentTerminalProblem,
} from './terminal.js';
import type {
  BlockResolution,
  BlockReason,
  WorkApplyResult,
  WorkId,
  WorkItem,
  WorkOperation,
  WorkRejectionCode,
  WorkStatus,
} from './types.js';
import { WAIVABLE_CONSTRAINTS, WORK_SCOPES, WORK_STATUSES } from './types.js';
import { staleWorkUpdate } from './update-condition.js';
import { workUpdatePatch } from './update-patch.js';

// ── 小工具 ────────────────────────────────────────────────────────────────

function reject(code: WorkRejectionCode, message: string): WorkApplyResult {
  return { ok: false, code, message };
}

function accept(
  items: readonly WorkItem[],
  changed: readonly WorkId[],
  cascaded: readonly WorkId[] = [],
): WorkApplyResult {
  return cascaded.length === 0
    ? { ok: true, items, changed }
    : { ok: true, items, changed, cascaded };
}

function nonEmpty(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

const isTerminal = isTerminalStatus;

/**
 * 两份工作项是否逐字段相同。
 *
 * 用序列化比较是安全的：`next` 永远由 `{ ...previous, … }` 派生，键序因此与 `previous`
 * 一致。顺带得到一条需要的语义——**「键不存在」与「键为 undefined」视为同一件事**，
 * 契约里两者同义（`readonly blockReason?: BlockReason | undefined`）。
 */
function isSame(previous: WorkItem, next: WorkItem): boolean {
  return JSON.stringify(previous) === JSON.stringify(next);
}

type Index = ReadonlyMap<WorkId, WorkItem>;

/** 建索引；集合自身就有重复标识时返回 `null`——那是一份读回来就已经坏掉的树。 */
function indexOf(items: readonly WorkItem[]): Map<WorkId, WorkItem> | null {
  const index = new Map<WorkId, WorkItem>();
  for (const entry of items) {
    if (index.has(entry.id)) {
      return null;
    }
    index.set(entry.id, entry);
  }
  return index;
}

// ── 校验 ──────────────────────────────────────────────────────────────────

/**
 * 受阻原因的结构校验。**核心是那个可定位的标识不能是空的**——空标识等于没有原因，
 * 条件满足时自动恢复永远找不到该恢复哪一项，且不会有任何东西报错。
 */
function reasonProblem(reason: BlockReason): string | undefined {
  switch (reason.kind) {
    case 'awaiting-user':
      return nonEmpty(reason.requestId) ? undefined : '等待用户应答的原因必须带非空 requestId';
    case 'awaiting-dependency':
      return nonEmpty(reason.workId) ? undefined : '等待依赖的原因必须带非空 workId';
    case 'awaiting-approval':
      return nonEmpty(reason.approvalId) ? undefined : '等待审批的原因必须带非空 approvalId';
    case 'awaiting-quota':
      if (!nonEmpty(reason.resource)) {
        return '等待配额的原因必须带非空 resource';
      }
      // 重试间隔是端点给的，端点没给就该缺省——一个负数或 NaN 只会让调度器算出一个假的唤醒时刻。
      return reason.retryAfterMs === undefined ||
        (Number.isFinite(reason.retryAfterMs) && reason.retryAfterMs >= 0)
        ? undefined
        : '重试间隔必须是非负有限数';
    default:
      // 类型上到不了这里，数据上到得了：集合是从日志读回来的，日志可能来自另一个版本。
      return `未知的受阻原因类型 ${String((reason as { kind?: unknown }).kind)}`;
  }
}

/** 状态与受阻原因必须彼此自洽：受阻必有原因，非受阻必无原因。 */
function coherenceProblem(status: WorkStatus, reason: BlockReason | undefined): string | undefined {
  if (status === 'blocked') {
    return reason === undefined ? '置为受阻必须带结构化的受阻原因' : reasonProblem(reason);
  }
  return reason === undefined ? undefined : `状态 ${status} 不得携带受阻原因`;
}

function itemProblem(entry: WorkItem): string | undefined {
  if (!nonEmpty(entry.id)) {
    return '工作项标识不能为空';
  }
  if (!nonEmpty(entry.title)) {
    return '工作项标题不能为空';
  }
  if (!WORK_STATUSES.includes(entry.status)) {
    return `未知的工作项状态 ${String(entry.status)}`;
  }
  if (!WORK_SCOPES.includes(entry.scope)) {
    return `未知的作用域 ${String(entry.scope)}`;
  }
  if (entry.parentId !== undefined && !nonEmpty(entry.parentId)) {
    return '父项标识不能是空字符串';
  }
  return coherenceProblem(entry.status, entry.blockReason);
}

/**
 * 两个闸门码从这里**再导出一次**。
 *
 * 它们的定义随闸门一起搬去了 `gates.ts`，但调用方一直是从本模块拿的——不变量的唯一
 * 入口在这里，码也该从这里拿。让每个调用方去认识内部的切分，等于把一次纯粹的文件拆分
 * 变成一次公开契约变更。
 *
 * **`entryProblem` 走同一条路，但它转出去的理由是另一条**：调度器（今天是
 * `@topos/plugin-team` 的自动派发）要在写之前问一句「这一项此刻推得动吗」，而那个
 * 判据必须与写路径上真正拦它的那一份**是同一个函数**。自己照着抄一份的下场
 * `gates.ts` 的文件头已经写了：「闸门说不行、调度器说就绪」这种没人解释得清的死循环。
 * 转出的是**判定**不是施加——落地仍然只有 `applyWorkOperation` 一条路。
 */
export { APPROVAL_REQUIRED_CODE, REQUIRED_PENDING_CODE, entryProblem };

// ── 状态机 ────────────────────────────────────────────────────────────────

/**
 * 合法跳变表。
 *
 * 三个终态的行**是空的**：终态出去的唯一通路是 `reopen`。这不是繁文缛节——
 * 「这一项其实还没完」是个决定，得有人明确地下；混在一次普通 `update` 里，它和一次
 * 手滑长得一模一样，而事后没有任何东西能把两者分开。
 *
 * 非终态之间不设限：`pending → done`（琐碎项直接勾掉）、`in_progress → pending`
 * （让出当前推进）这类跳变都是真实且无害的，禁掉只会逼模型走两步凑出同一个结果。
 */
const LEGAL_TRANSITIONS: Record<WorkStatus, readonly WorkStatus[]> = {
  pending: ['pending', 'in_progress', 'blocked', 'done', 'failed', 'cancelled'],
  in_progress: ['pending', 'in_progress', 'blocked', 'done', 'failed', 'cancelled'],
  blocked: ['pending', 'in_progress', 'blocked', 'done', 'failed', 'cancelled'],
  done: [],
  failed: [],
  cancelled: [],
};

function transitionProblem(current: WorkItem, to: WorkStatus): string | undefined {
  if (isTerminal(current.status)) {
    return `工作项 ${current.id} 处于终态 ${current.status}，状态变更必须先经 reopen 显式重开`;
  }
  return LEGAL_TRANSITIONS[current.status].includes(to)
    ? undefined
    : `状态跳变非法：${current.status} → ${to}`;
}

type ReasonOutcome = { readonly problem: string } | { readonly reason: BlockReason | undefined };

/** 算出这次更新之后该带哪条受阻原因。离开受阻时一律清空（文件头第 4 条）。 */
function nextReason(
  current: WorkItem,
  status: WorkStatus,
  provided: BlockReason | null | undefined,
): ReasonOutcome {
  if (status !== 'blocked') {
    return provided === null || provided === undefined
      ? { reason: undefined }
      : { problem: `状态 ${status} 不得携带受阻原因` };
  }
  if (provided === null) {
    return { problem: '置为受阻的同时清空受阻原因是自相矛盾的' };
  }
  // 已经受阻且这次没给新原因，就沿用旧的：改个标题不该把"在等什么"弄丢。
  const reason = provided ?? (current.status === 'blocked' ? current.blockReason : undefined);
  const problem = coherenceProblem('blocked', reason);
  return problem === undefined ? { reason } : { problem };
}

// ── 操作 ──────────────────────────────────────────────────────────────────

/**
 * 落一次改动。内容没变就如实报"没变"，不谎报一次变更去骗下游做同步。
 *
 * ## 换了层就排到末尾
 *
 * 「必经」判的是**同层中排在它前面的兄弟**，而"前面"就是数组顺序（`gates.ts` 的
 * `requiredBlocker`：树序即落盘顺序，流程模板的步骤顺序原样落成这个顺序）。原地替换
 * 会保留旧位置，于是一个**建得早**的项挪进新层之后插在那一层的必经项前面——同一层里
 * 两个项对同一条必经约束给出相反答案，差别只是谁先被创建（独立评审的探针跑出来的）。
 *
 * 挪到末尾是唯一说得通的位置：**它是刚加入这一层的，本来就该排在既有的那些后面。**
 * 不换层的更新一律原地替换——那时位置本来就没有理由变。
 *
 * **这条只落在本函数这一条提交路上。** 进入终态那一路（有活后代时）走的是
 * `commitTerminal` → `cascadeCancel`，不经过这里，于是「挪层 + 置为完成、且有未了结子项」
 * 这一种组合下，那一项在新层里保留旧位置。影响小（它已经是终态、不再被必经判据问到），
 * 但这条不变量目前是**一个半实现**——独立评审指出的，写下来免得下一个人以为它是全的。
 */
function commit(items: readonly WorkItem[], previous: WorkItem, next: WorkItem): WorkApplyResult {
  if (isSame(previous, next)) {
    return accept([...items], []);
  }
  if (previous.parentId === next.parentId) {
    return accept(
      items.map((entry) => (entry.id === next.id ? next : entry)),
      [next.id],
    );
  }
  return accept([...items.filter((entry) => entry.id !== next.id), next], [next.id]);
}

/**
 * 建项这一刻**把「在等前置」写进状态**：声明了前置、而前置此刻还没满足的**待办**项，
 * 落成 `blocked` + `awaiting-dependency`（`topos-team-activity` D2 的**设置**那一半）。
 *
 * ## 这一半此前整个不存在
 *
 * D2 那张分工表写的是「`blockReason` 由 `dependsOn` 与各项状态驱动」，而落地的只有
 * **解除**那一半（`withDependentsResumed` → `resumeMove`）。设置那一半没有任何一处做：
 * `tools.ts` 的 `work_create` 把 `status` 硬编成 `pending`、入参里没有 `status` 也没有
 * `blockReason`，全仓也没有别的 `pending → blocked` 迁移。于是一条等着前置的项**安静
 * 停在 `pending`**，而 D2 自己列出的后果今天真实存在：`view.ts` 的裁剪面只捞
 * `status === 'blocked'` 的项，一个 `pending` 但前置未满足的项**在不聚焦时模型根本
 * 看不见**——它读到的树里那一项不在，于是它以为自己什么都没安排。
 *
 * ## 为什么落在这里，而不是落在 `work_create` 里
 *
 * 「等前置的项是受阻的」是一条**树的不变量**，不是工具面的一句润饰。落在工具里的话，
 * 别的建项入口（流程实例化、子代理容器、宿主的记忆项）各自会长出不同的答案，而漏掉
 * 不会有任何一处报错。这里是**唯一入口**（文件头），一处落地即全仓一致。
 *
 * ## 三条边界
 *
 *  1. **只改 `pending`。** 调用方明确要建一个 `in_progress` / `done` 的项时不接管——
 *     那两档由 `createGateProblem` 拒（`unmetDependencyProblem`），而**拒绝比默默改成
 *     另一个状态诚实**：调用方说的是"现在就开工"，它该听见"还轮不到"。
 *  2. **判据一律问 `readyOf`**，与闸门、与恢复那条路同一个函数。第二份判据的下场
 *     `gates.ts` 的文件头写死了。
 *  3. **重放逐字可复现**：落盘的记录仍是调用方给的那一份，本函数是折叠时的一个纯函数，
 *     同一个位置上的索引每次都一样，因此每次读回来的树完全相同。
 */
function withDependencyBlock(index: Index, entry: WorkItem): WorkItem {
  if (entry.status !== 'pending') {
    return entry;
  }
  const readiness = readyOf(index, entry);
  return readiness.ready
    ? entry
    : {
        ...entry,
        status: 'blocked',
        blockReason: { kind: 'awaiting-dependency', workId: readiness.waitingFor },
      };
}

/** 建项这一刻要过的闸门。新项还没有后代，因此终态那一侧无事可判。 */
function createGateProblem(index: Index, entry: WorkItem): WorkApplyResult | undefined {
  if (entry.status === 'in_progress') {
    return entryProblem(index, entry);
  }
  return entry.status === 'done' ? settleProblem(index, entry) : undefined;
}

function applyCreate(items: readonly WorkItem[], index: Index, entry: WorkItem): WorkApplyResult {
  const problem = itemProblem(entry);
  if (problem !== undefined) {
    return reject('invalid-input', problem);
  }
  if (index.has(entry.id)) {
    return reject('duplicate-id', `工作项 ${entry.id} 已存在`);
  }
  const parented = parentProblem(index, entry, '创建子项');
  if (parented !== undefined) {
    return parented;
  }
  // 依赖是**第二张图**，上面那一整段一行都盖不到它：`hasCycle` 沿的是 `parentId`，
  // 而 `widerThan` 上面比的是父项。三条形状（成环 / 跨作用域方向 / 悬空）在 `depends.ts`。
  const depends = dependsProblem(index, entry);
  if (depends !== undefined) {
    return depends;
  }
  // 建项也要过这几道闸门，否则"先建一个进行中的项"就是一条绕过去的暗道。
  // 一个刚建出来的项不可能已经拿到审批，需审批的项因此只能先建成待办再走审批那条路。
  // `done` 走的是必经这一道（**只有这一道**）：直接建一个已完成的后继，
  // 与把后继勾成完成是同一次跳过。
  const gate = createGateProblem(index, entry);
  if (gate !== undefined) {
    return gate;
  }
  // **闸门之后才落**：`withDependencyBlock` 只接管 `pending` 那一档，而 `in_progress`
  // 与 `done` 那两档要的是**一次明确的拒绝**（上面那道闸），不是被悄悄改成另一个状态。
  const landed = withDependencyBlock(index, createdAttemptOf(entry));
  return accept([...items, landed], [landed.id]);
}

function updatePreconditionProblem(
  current: WorkItem,
  op: Extract<WorkOperation, { kind: 'update' }>,
): WorkApplyResult | undefined {
  if (staleWorkUpdate(current, op)) {
    return reject('stale-write', `工作项 ${op.id} 的权威状态已变化`);
  }
  if (op.title !== undefined && !nonEmpty(op.title)) {
    return reject('invalid-input', '工作项标题不能为空');
  }
  if (op.status !== undefined && !WORK_STATUSES.includes(op.status)) {
    return reject('invalid-input', `未知的工作项状态 ${String(op.status)}`);
  }
  if (op.status === undefined) {
    return undefined;
  }
  const problem = transitionProblem(current, op.status);
  return problem === undefined ? undefined : reject('illegal-transition', problem);
}

function withUpdateEvidence(
  current: WorkItem,
  next: WorkItem,
  enteringTerminal: boolean,
  result: WorkApplyResult,
): WorkApplyResult {
  if (!result.ok) {
    return result;
  }
  const cancelled =
    enteringTerminal && next.status === 'cancelled' && current.status === 'in_progress'
      ? { ...result, cancelledAttempts: [current, ...(result.cancelledAttempts ?? [])] }
      : result;
  return current.status !== 'in_progress' && next.status === 'in_progress'
    ? { ...cancelled, entered: [next.id] }
    : cancelled;
}

function applyUpdate(
  items: readonly WorkItem[],
  index: Index,
  op: Extract<WorkOperation, { kind: 'update' }>,
): WorkApplyResult {
  const current = index.get(op.id);
  if (current === undefined) {
    return reject('not-found', `工作项 ${op.id} 不存在`);
  }
  const precondition = updatePreconditionProblem(current, op);
  if (precondition !== undefined) {
    return precondition;
  }
  const status = op.status ?? current.status;
  const outcome = nextReason(current, status, op.blockReason);
  if ('problem' in outcome) {
    return reject('invalid-input', outcome.problem);
  }
  const relocated = relocationProblem(index, current, op, status);
  if (relocated !== undefined) {
    return relocated;
  }
  /*
   * **下面两道闸吃的是「新层级 + 旧状态」那一份**，不是 `current`，也不是全新的那一份。
   *
   * 独立评审实测出来的洞：它们此前吃 `current`，而 `current.parentId` 是**旧的**。于是
   * 一次 `{ parentId, status }` 的组合调用里，同层名额与必经判的都是它**正要离开的那一层**
   * ——两个方向都错：挪进一个有人在跑的层会放行（落地即同层两个 `in_progress`），
   * 而从一个忙着的层挪进空层反被拒，理由还指名一个与新层无关的兄弟。
   *
   * 状态**仍取旧值**，这一条不能顺手改：`entryProblem` 的审批那一格问的是"它是不是刚从
   * 一条已登记的审批上被放行"，只有旧状态答得出（`gates.ts` 那段写着）。
   * 与上面 `relocationProblem` 要的那一份刚好相反——那道闸判的是落地之后的样子，
   * 所以要新状态。**两份事实各有各的对，合成一份必然有一边是错的。**
   */
  const atNextLayer: WorkItem = { ...current, parentId: nextParentIdOf(current, op) };
  // 已经在进行中的项不与自己相撞，也不被反复要求审批：这一步不是一次"进入"。
  if (status === 'in_progress' && current.status !== 'in_progress') {
    const problem = entryProblem(index, atNextLayer);
    if (problem !== undefined) {
      return problem;
    }
  }
  // **进入终态**与"修订一个已经终结的项"是两件事。`op.status` 缺省时 `status` 会等于
  // 当前状态，于是一次改 detail 的更新在这里长得和一次收尾一模一样；不区分的话，
  // 给一个 legacy 的 `done` 项改个标题都会被后代挡下——而那次更新救不回任何东西。
  const entering = isTerminal(status) && !isTerminal(current.status);
  if (entering && status === 'done') {
    const problem = settleProblem(index, atNextLayer);
    if (problem !== undefined) {
      return problem;
    }
  }
  const patched: WorkItem = {
    ...current,
    ...workUpdatePatch(op),
    status,
    blockReason: outcome.reason,
  };
  const next = enteredAttemptOf(current, patched);
  const result = entering
    ? commitTerminal(items, index, current, next)
    : commit(items, current, next);
  return withUpdateEvidence(current, next, entering, result);
}

/**
 * 落一次**进入终态**的更新，连同它引发的级联。
 *
 * 级联在这里、在一次操作**内部**完成，不外泄成额外的操作交给调用方补跑：外泄的话，
 * 每个写入点都要"记得把级联那批也落一次盘"，而漏掉不会有任何地方报错。
 */
function commitTerminal(
  items: readonly WorkItem[],
  index: Index,
  current: WorkItem,
  next: WorkItem,
): WorkApplyResult {
  const open = openDescendantsOf(index, next);
  if (next.status === 'done') {
    const problem = completionProblem(open, next);
    if (problem !== undefined) {
      return problem;
    }
  }
  const settled = settleWith(items, index, current, next, open);
  // 落 `done` 的那一刻**顺带解开等着它的那些项**。挂在这里而不是挂在某个写入点上，
  // 是因为进 `done` 的路不止一条（模型的工具面、执行体收尾、孤儿回收），而这里是它们
  // **共同的必经之地**；挂在写入点上就等着漏掉其中一条，而漏掉的表现是"前置早完了，
  // 后继一直等着"，没有任何地方会报错。
  //
  // **只有 `done` 触发**：`failed` / `cancelled` 的前置同样挡住后继（判据是"必须完成"
  // 不是"必须收尾"，D1），它们的出路是显式豁免，不是把后继放出去。
  return next.status === 'done' ? withDependentsResumed(settled, next.id) : settled;
}

/** 落地本身：没有活后代就是一次普通提交，有就连带级联收尾。 */
function settleWith(
  items: readonly WorkItem[],
  index: Index,
  current: WorkItem,
  next: WorkItem,
  open: readonly WorkItem[],
): WorkApplyResult {
  if (open.length === 0) {
    return commit(items, current, next);
  }
  // 级联的目标一律 `cancelled`，且**不再过任何闸门**：放弃是一个决定，无条件生效。
  // 让它去过必经那一道的话，一个排在必经项之后的子项会把整批拒掉，父项永远收不了尾。
  const cascaded = cascadeCancel(items, index, next);
  const result = accept(cascaded.items, [next.id, ...cascaded.cascaded], cascaded.cascaded);
  const running = open.filter((item) => item.status === 'in_progress');
  return result.ok && running.length > 0 ? { ...result, cancelledAttempts: running } : result;
}

function applyRescope(
  items: readonly WorkItem[],
  index: Index,
  op: Extract<WorkOperation, { kind: 'rescope' }>,
): WorkApplyResult {
  const current = index.get(op.id);
  if (current === undefined) {
    return reject('not-found', `工作项 ${op.id} 不存在`);
  }
  if (!WORK_SCOPES.includes(op.scope)) {
    return reject('invalid-input', `未知的作用域 ${String(op.scope)}`);
  }
  const parent = current.parentId === undefined ? undefined : index.get(current.parentId);
  if (parent !== undefined && widerThan(op.scope, parent.scope)) {
    return reject(
      'scope-mismatch',
      `${op.id} 提升到 ${op.scope} 会越过父项 ${parent.id} 的 ${parent.scope}`,
    );
  }
  // 反向也要看：把父项降窄，等于让它的每个子项都变宽。
  for (const child of index.values()) {
    if (child.parentId === op.id && widerThan(child.scope, op.scope)) {
      return reject(
        'scope-mismatch',
        `${op.id} 降到 ${op.scope} 会让子项 ${child.id} 的 ${child.scope} 更宽`,
      );
    }
  }
  // 依赖那张图同样被 rescope 破坏，且同样**双向**：把依赖方提升上去会越过它的前置
  // （会话级 A 依赖会话级 B，A 提升到工作区就成了被禁的形状），把前置降窄则让依赖它的
  // 那些失去一个活得够久的前置。**只堵建项挡不住这两条**，而它们的失败形态是永久卡死。
  //
  // 整份判据一起过，不挑着过：挑着过就得在两处各维护一份"哪几条与 rescope 有关"的判断，
  // 而那份判断错了不会有任何地方红。成环与悬空在 rescope 下恒不变（这次操作既不动依赖图
  // 的边，也不增删项），因此那两条在这条路上等于一次复查——复查一份读回来就坏了的树，
  // 宁可拒。
  const depends = dependsProblem(index, { ...current, scope: op.scope });
  if (depends !== undefined) {
    return depends;
  }
  const dependents = dependentScopeProblem(index, op.id, op.scope);
  if (dependents !== undefined) {
    return dependents;
  }
  return commit(items, current, { ...current, scope: op.scope });
}

function applyReopen(items: readonly WorkItem[], index: Index, id: WorkId): WorkApplyResult {
  const current = index.get(id);
  if (current === undefined) {
    return reject('not-found', `工作项 ${id} 不存在`);
  }
  if (!isTerminal(current.status)) {
    return reject(
      'illegal-transition',
      `工作项 ${id} 当前状态 ${current.status} 不是终态，没有需要取消的终结`,
    );
  }
  // 「终态项不得有非终态后代」的第三个入口：父项还终结着，重开它的子项就会当场造出
  // 一个终态项带活后代的状态。只查直接父项就够——作用域自上而下只会变窄，因此一个终态的
  // 同域祖先不可能隔着一个非终态的同域父项。
  const parent = current.parentId === undefined ? undefined : index.get(current.parentId);
  const terminalParent = parentTerminalProblem(parent, current, '重开子项');
  if (terminalParent !== undefined) {
    return terminalParent;
  }
  // 顺手清掉可能残留的受阻原因：终态项本不该带它，带着就是一条会误导自动恢复的旧账。
  return commit(items, current, { ...current, status: 'pending', blockReason: undefined });
}

/**
 * 豁免一条硬约束。
 *
 * **只往 `waivers` 上追加，绝不动被豁免的那个字段**：改写了，事后只看得到
 * 「这一项本来就没有这条约束」，看不到「这里有一条硬约束被人豁免过」，而后者才是
 * 这次操作存在的全部理由。
 */
function applyWaive(
  items: readonly WorkItem[],
  index: Index,
  op: Extract<WorkOperation, { kind: 'waive' }>,
): WorkApplyResult {
  const current = index.get(op.id);
  if (current === undefined) {
    return reject('not-found', `工作项 ${op.id} 不存在`);
  }
  // 先判枚举再判理由：豁免一条结构性约束时，「这条路根本不存在」比「你还没写理由」
  // 更该被听见——补上理由再试一次仍然不会过。
  if (!isWaivable(op.constraint)) {
    return reject(
      'not-waivable',
      `${String(op.constraint)} 不在可豁免的约束里（只有 ${WAIVABLE_CONSTRAINTS.join(' / ')} 可豁免）；结构性约束没有豁免形态，只能去满足它`,
    );
  }
  if (!nonEmpty(op.reason)) {
    return reject('invalid-input', '豁免必须带非空理由——没有理由的豁免在日志里与一次手滑无法分辨');
  }
  const waivers = [...(current.waivers ?? []), { constraint: op.constraint, reason: op.reason }];
  const result = commit(items, current, { ...current, waivers });
  // 豁免掉「作为前置挡着人」这条之后，被它挡着的那些项此刻可能已经就绪——这与「落 done」
  // 是同一件事的两种发生方式（"这一项不再挡人了"），因此走同一条恢复路径。不接的话，
  // 豁免会变成一个说了不算的决定：约束确实不作数了，而等着它的那些项仍然停在受阻，
  // 且没有任何地方会报错。
  return op.constraint === 'awaiting-dependency' ? withDependentsResumed(result, op.id) : result;
}

/**
 * 施加一次操作。**唯一的入口**：所有不变量都在这条路径上，绕过它就没有任何保证。
 */
export function applyWorkOperation(
  items: readonly WorkItem[],
  operation: WorkOperation,
): WorkApplyResult {
  const index = indexOf(items);
  if (index === null) {
    return reject('duplicate-id', '工作项集合里存在重复标识');
  }
  switch (operation.kind) {
    case 'create':
      return applyCreate(items, index, operation.item);
    case 'update':
      return applyUpdate(items, index, operation);
    case 'rescope':
      return applyRescope(items, index, operation);
    case 'reopen':
      return applyReopen(items, index, operation.id);
    case 'waive':
      return applyWaive(items, index, operation);
    default:
      // 同样到得了：帧可能来自一个更新的端。静默忽略会让对面以为改动生效了。
      return reject(
        'invalid-input',
        `未知的操作种类 ${String((operation as { kind?: unknown }).kind)}`,
      );
  }
}

/**
 * 按顺序施加一批操作。**任一条被拒则整批不落地**——半棵树比没有树更糟：
 * 调用方不知道停在哪一步，重试就会把已生效的那几条再来一遍。
 */
export function applyWorkOperations(
  items: readonly WorkItem[],
  operations: readonly WorkOperation[],
): WorkApplyResult {
  let current: readonly WorkItem[] = items;
  const changed: WorkId[] = [];
  const cascaded: WorkId[] = [];
  const entered: WorkId[] = [];
  const cancelledAttempts: WorkItem[] = [];
  for (const operation of operations) {
    const result = applyWorkOperation(current, operation);
    if (!result.ok) {
      return result;
    }
    current = result.items;
    changed.push(...result.changed);
    cascaded.push(...(result.cascaded ?? []));
    entered.push(...(result.entered ?? []));
    for (const attempt of result.cancelledAttempts ?? []) {
      if (!cancelledAttempts.some((current) => current.id === attempt.id)) {
        cancelledAttempts.push(attempt);
      }
    }
  }
  let result = accept([...current], changed, cascaded);
  if (!result.ok) {
    return result;
  }
  if (cancelledAttempts.length > 0) {
    result = { ...result, cancelledAttempts };
  }
  return entered.length === 0 ? result : { ...result, entered: [...new Set(entered)] };
}

// ── 审批的判定面 ──────────────────────────────────────────────────────────

/** 一次待办的审批：批的是哪一项。标题一并带上，应答方总得知道自己在批什么。 */
export interface WorkApprovalNeed {
  readonly workId: WorkId;
  readonly title: string;
}

/** 这次操作会把哪一项推进"进行中"。不推进就无审批可言。 */
function approvalTarget(
  items: readonly WorkItem[],
  operation: WorkOperation,
): WorkItem | undefined {
  if (operation.kind === 'create') {
    return operation.item.status === 'in_progress' ? operation.item : undefined;
  }
  if (operation.kind !== 'update' || operation.status !== 'in_progress') {
    return undefined;
  }
  const current = items.find((entry) => entry.id === operation.id);
  return current === undefined || current.status === 'in_progress' ? undefined : current;
}

/**
 * **判定**：这次操作要不要先取得审批。
 *
 * 判定与执行分开是被迫也是应该：审批是异步的，塞进 `applyWorkOperation` 会让它不再是
 * 纯函数。分开之后，调用方（`work/approval.ts`、工具面、端上的预览）都能在**动手之前**
 * 问出"这一步会不会弹审批"，而强制力仍在施加路径上——判定漏问不会让约束失效。
 *
 * 与施加路径共用同一个判据（`approvalMissing`），因此两边不会漂移；漂移的话调用方会
 * 陷入"判定说不用问、施加却拒了"的死循环，而这种循环跑起来之前看不出来。注意它只回答
 * 审批这一件事：这次操作若还撞上别的不变量（同层有人在跑、必经前驱没完成），施加会先
 * 报那一条——所以调用方该先干跑一次再决定要不要打扰用户。
 */
export function approvalNeededFor(
  items: readonly WorkItem[],
  operation: WorkOperation,
): WorkApprovalNeed | undefined {
  const target = approvalTarget(items, operation);
  return target === undefined || !approvalMissing(target)
    ? undefined
    : { workId: target.id, title: target.title };
}

// ── 受阻条件的满足与恢复 ──────────────────────────────────────────────────

/**
 * 「谁在等这个条件、它该落到哪」的**判定**在 `resume.ts`，这里只管**施加**。
 *
 * `findBlockedBy` 从本模块**再导出一次**，理由与上面那两个闸门码逐字相同：调用方一直是
 * 从这里拿的，让每个调用方去认识内部的切分，等于把一次纯粹的文件拆分变成一次公开契约变更。
 */
export { findBlockedBy };

/**
 * 把等着这个条件的项恢复为**可执行**（`pending`），并清掉受阻原因。
 *
 * 恢复到 `pending` 而不是 `in_progress`：恢复只回答"它不再被卡着了"，不回答"现在就该做它"。
 * 直接置为进行中会与同层已在推进的那一项撞车，于是恢复要么失败、要么就得为它破例——
 * 一个为自动恢复开的例外，等于这条不变量不存在。
 *
 * **恢复不越过声明**：一个还欠着别的前置的项不会因为这一个条件满足就被放出来，
 * 它的"卡在谁"改指下一个（判定在 `resume.ts` 的 `resumeMove`）。没有这一条，
 * 「t1、t2 都完成才轮到 t3」在恢复这条路上就静默失效了——而闸门那边仍然拦着它，
 * 于是模型会看到一个"可以做、一做就被拒"的项。
 *
 * 没有项在等这个条件不是错误：重复投递的应答、已被取消的等待者都会走到这里，
 * 返回一份原样的集合与空的变更列表。
 */
export function resumeBlocked(
  items: readonly WorkItem[],
  resolution: BlockResolution,
): WorkApplyResult {
  // 容忍重复标识的索引（后来的覆盖先前的）：真有重复时，下面那条施加路径会以
  // `duplicate-id` 拒掉整批，判据在这里多算一次也改不了结论。
  const index: Index = new Map(items.map((entry) => [entry.id, entry]));
  const operations = findBlockedBy(items, resolution)
    .map((entry) => resumeMove(index, entry))
    .filter((operation): operation is WorkOperation => operation !== undefined);
  // 走同一条施加路径，恢复因此不可能绕过任何不变量。
  return applyWorkOperations(items, operations);
}

/**
 * 把等着 `id` 的那些项按此刻的前置状态重新安置。**级联同一条纪律：在一次操作内部完成**
 * （文件头第 4 条）——外泄成"调用方记得补跑一次"的话，漏跑不会有任何地方报错，
 * 而盘上会留下一条前置早已完成、自己仍然受阻的项。
 *
 * 两个触发点，都是"这一项不再挡着人了"的一种发生方式：落 `done`（`commitTerminal`），
 * 以及被豁免掉 `awaiting-dependency`（`applyWaive`）。
 */
function withDependentsResumed(result: WorkApplyResult, id: WorkId): WorkApplyResult {
  if (!result.ok) {
    return result;
  }
  const resumed = resumeBlocked(result.items, { kind: 'awaiting-dependency', workId: id });
  if (!resumed.ok) {
    // 走不到：恢复只发 `pending` / `blocked` 两种更新，两者都不过任何闸门。真走到了
    // 说明入参那份集合本身就坏了（重复标识），那时**整次操作一起拒**——半棵解开一半的树
    // 比不解开更难查。
    return resumed;
  }
  const changed = [
    ...result.changed,
    ...resumed.changed.filter((one) => !result.changed.includes(one)),
  ];
  const accepted = accept(resumed.items, changed, result.cascaded ?? []);
  return accepted.ok && result.cancelledAttempts !== undefined
    ? { ...accepted, cancelledAttempts: result.cancelledAttempts }
    : accepted;
}
