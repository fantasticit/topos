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
import {
  APPROVAL_REQUIRED_CODE,
  REQUIRED_PENDING_CODE,
  approvalMissing,
  entryProblem,
  requiredProblem,
} from './gates.js';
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
  WorkScope,
  WorkStatus,
} from './types.js';
import { WORK_SCOPES, WORK_STATUSES } from './types.js';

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

const SCOPE_RANK: Record<WorkScope, number> = { session: 0, workspace: 1 };

/** 子项作用域是否比父项更宽。工作区级的项不能挂在会话级的项下面：父项随会话消失，子项不该。 */
function widerThan(child: WorkScope, parent: WorkScope): boolean {
  return SCOPE_RANK[child] > SCOPE_RANK[parent];
}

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
 */
export { APPROVAL_REQUIRED_CODE, REQUIRED_PENDING_CODE };

// ── 环 ────────────────────────────────────────────────────────────────────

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

/** 落一次改动。内容没变就如实报"没变"，不谎报一次变更去骗下游做同步。 */
function commit(items: readonly WorkItem[], previous: WorkItem, next: WorkItem): WorkApplyResult {
  if (isSame(previous, next)) {
    return accept([...items], []);
  }
  return accept(
    items.map((entry) => (entry.id === next.id ? next : entry)),
    [next.id],
  );
}

/** 建项这一刻要过的闸门。新项还没有后代，因此终态那一侧无事可判。 */
function createGateProblem(index: Index, entry: WorkItem): WorkApplyResult | undefined {
  if (entry.status === 'in_progress') {
    return entryProblem(index, entry);
  }
  return entry.status === 'done' ? requiredProblem(index, entry, '直接置为完成') : undefined;
}

function applyCreate(items: readonly WorkItem[], index: Index, entry: WorkItem): WorkApplyResult {
  const problem = itemProblem(entry);
  if (problem !== undefined) {
    return reject('invalid-input', problem);
  }
  if (index.has(entry.id)) {
    return reject('duplicate-id', `工作项 ${entry.id} 已存在`);
  }
  if (entry.parentId !== undefined) {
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
    // 「终态项不得有非终态后代」的第二个入口。写成不变量而不是一条级联规则，
    // 三个入口才守得住同一件事——只堵"父项进终态"那一个口子的话，绕过去只需要换个顺序：
    // 先把父项 done，再在它下面建一个待办。
    const terminalParent = parentTerminalProblem(parent, entry, '创建子项');
    if (terminalParent !== undefined) {
      return terminalParent;
    }
    const next = new Map(index);
    next.set(entry.id, entry);
    if (hasCycle(next, entry.id)) {
      return reject('cycle', `把 ${entry.id} 挂在 ${entry.parentId} 下会形成环`);
    }
  }
  // 建项也要过这几道闸门，否则"先建一个进行中的项"就是一条绕过去的暗道。
  // 一个刚建出来的项不可能已经拿到审批，需审批的项因此只能先建成待办再走审批那条路。
  // `done` 走的是必经这一道（**只有这一道**）：直接建一个已完成的后继，
  // 与把后继勾成完成是同一次跳过。
  const gate = createGateProblem(index, entry);
  if (gate !== undefined) {
    return gate;
  }
  return accept([...items, entry], [entry.id]);
}

/** 更新操作里那几个"给了才改"的字段。给 `undefined` 表示不动，不是"改成空"。 */
function patchOf(op: Extract<WorkOperation, { kind: 'update' }>): Partial<WorkItem> {
  const draft: Record<string, unknown> = {};
  if (op.title !== undefined) {
    draft.title = op.title;
  }
  if (op.detail !== undefined) {
    draft.detail = op.detail;
  }
  if (op.assignee !== undefined) {
    draft.assignee = op.assignee;
  }
  if (op.outputLocator !== undefined) {
    draft.outputLocator = op.outputLocator;
  }
  // 收尾原因与开始时刻都是**结构化字段**，不许塞进 `detail` 靠分隔符切：
  // 塞进去的话，"为什么失败"就依赖一段分隔符文案，改一次措辞所有读取方一起失效。
  if (op.terminalReason !== undefined) {
    draft.terminalReason = op.terminalReason;
  }
  if (op.startedAt !== undefined) {
    draft.startedAt = op.startedAt;
  }
  return draft as Partial<WorkItem>;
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
  if (op.title !== undefined && !nonEmpty(op.title)) {
    return reject('invalid-input', '工作项标题不能为空');
  }
  if (op.status !== undefined && !WORK_STATUSES.includes(op.status)) {
    return reject('invalid-input', `未知的工作项状态 ${String(op.status)}`);
  }
  if (op.status !== undefined) {
    const problem = transitionProblem(current, op.status);
    if (problem !== undefined) {
      return reject('illegal-transition', problem);
    }
  }
  const status = op.status ?? current.status;
  const outcome = nextReason(current, status, op.blockReason);
  if ('problem' in outcome) {
    return reject('invalid-input', outcome.problem);
  }
  // 已经在进行中的项不与自己相撞，也不被反复要求审批：这一步不是一次"进入"。
  if (status === 'in_progress' && current.status !== 'in_progress') {
    const problem = entryProblem(index, current);
    if (problem !== undefined) {
      return problem;
    }
  }
  // **进入终态**与"修订一个已经终结的项"是两件事。`op.status` 缺省时 `status` 会等于
  // 当前状态，于是一次改 detail 的更新在这里长得和一次收尾一模一样；不区分的话，
  // 给一个 legacy 的 `done` 项改个标题都会被后代挡下——而那次更新救不回任何东西。
  const entering = isTerminal(status) && !isTerminal(current.status);
  if (entering && status === 'done') {
    const problem = requiredProblem(index, current, '直接置为完成');
    if (problem !== undefined) {
      return problem;
    }
  }
  const next: WorkItem = { ...current, ...patchOf(op), status, blockReason: outcome.reason };
  return entering ? commitTerminal(items, index, current, next) : commit(items, current, next);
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
  if (open.length === 0) {
    return commit(items, current, next);
  }
  // 级联的目标一律 `cancelled`，且**不再过任何闸门**：放弃是一个决定，无条件生效。
  // 让它去过必经那一道的话，一个排在必经项之后的子项会把整批拒掉，父项永远收不了尾。
  const cascaded = cascadeCancel(items, index, next);
  return accept(cascaded.items, [next.id, ...cascaded.cascaded], cascaded.cascaded);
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
      `${String(op.constraint)} 不在可豁免的约束里（只有 required 与 open-children 可豁免）；结构性约束没有豁免形态，只能去满足它`,
    );
  }
  if (!nonEmpty(op.reason)) {
    return reject('invalid-input', '豁免必须带非空理由——没有理由的豁免在日志里与一次手滑无法分辨');
  }
  const waivers = [...(current.waivers ?? []), { constraint: op.constraint, reason: op.reason }];
  return commit(items, current, { ...current, waivers });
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
  for (const operation of operations) {
    const result = applyWorkOperation(current, operation);
    if (!result.ok) {
      return result;
    }
    current = result.items;
    changed.push(...result.changed);
    cascaded.push(...(result.cascaded ?? []));
  }
  return accept([...current], changed, cascaded);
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

function matches(reason: BlockReason, resolution: BlockResolution): boolean {
  switch (resolution.kind) {
    case 'awaiting-user':
      return reason.kind === 'awaiting-user' && reason.requestId === resolution.requestId;
    case 'awaiting-dependency':
      return reason.kind === 'awaiting-dependency' && reason.workId === resolution.workId;
    case 'awaiting-approval':
      return reason.kind === 'awaiting-approval' && reason.approvalId === resolution.approvalId;
    case 'awaiting-quota':
      return reason.kind === 'awaiting-quota' && reason.resource === resolution.resource;
    default:
      return false;
  }
}

/**
 * 找出正等着这个条件的工作项。
 *
 * **只看 `blocked` 的项**：终态项身上残留的旧原因不该把它复活。
 */
export function findBlockedBy(
  items: readonly WorkItem[],
  resolution: BlockResolution,
): readonly WorkItem[] {
  return items.filter(
    (entry) =>
      entry.status === 'blocked' &&
      entry.blockReason !== undefined &&
      matches(entry.blockReason, resolution),
  );
}

/**
 * 把等着这个条件的项恢复为**可执行**（`pending`），并清掉受阻原因。
 *
 * 恢复到 `pending` 而不是 `in_progress`：恢复只回答"它不再被卡着了"，不回答"现在就该做它"。
 * 直接置为进行中会与同层已在推进的那一项撞车，于是恢复要么失败、要么就得为它破例——
 * 一个为自动恢复开的例外，等于这条不变量不存在。
 *
 * 没有项在等这个条件不是错误：重复投递的应答、已被取消的等待者都会走到这里，
 * 返回一份原样的集合与空的变更列表。
 */
export function resumeBlocked(
  items: readonly WorkItem[],
  resolution: BlockResolution,
): WorkApplyResult {
  const operations = findBlockedBy(items, resolution).map((entry): WorkOperation => ({
    kind: 'update',
    id: entry.id,
    status: 'pending',
    blockReason: null,
  }));
  // 走同一条施加路径，恢复因此不可能绕过任何不变量。
  return applyWorkOperations(items, operations);
}
