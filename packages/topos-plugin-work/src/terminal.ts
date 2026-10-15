/**
 * 终态不变量与豁免：**终态项不得有非终态后代**。
 *
 * 从 `tree.ts` 里分出来是行数逼出来的，但这条线本来就该在：`tree.ts` 那几条规矩看的是
 * **一层**（同层谁在跑、同层谁排在谁前面），这里看的是**一棵子树**（这一项之下还有没有
 * 活的东西）。两种视野各自成篇，混在一起谁都读不清。
 *
 * 四条本模块自己裁决的规矩，改之前先读：
 *
 *  1. **按终态分岔，不是三选一。** `done` 是一个**可证伪的声称**——子项没了结，这句话
 *     就是假的，因此拒绝；`cancelled` / `failed` 是一个**放弃的决定**——放弃无条件生效，
 *     因此级联收尾。要求模型在放弃一条线之前先逐个了结子项，是一条没有可证伪内容的仪式。
 *
 *  2. **只看同一作用域的后代。** `widerThan` 允许工作区父项挂会话子项；若不变量是全局的，
 *     会话 B 看不见 A 的会话子项而把父项 `done` 了，A 下次 `load()` 时看得见、重放这条
 *     记录撞上新规则 → `fold()` 抛错且**自愈不了**。根子在于新规则的方向与既有规则相反：
 *     `layer-busy` / `cycle` 是"看得越少越容易过"，它是"看得越多越容易被拒"。限定同域后，
 *     能看见父项的读者一定能看见它的同域后代，规则**读者无关**，重放一致。
 *
 *  3. **级联在一次操作内部完成，不外泄成额外的操作。** 外泄的话，每个写入点都要"记得把
 *     级联那批也落一次盘"，而漏掉不会有任何地方报错——那正是不变量长在写路径上的老毛病。
 *
 *  4. **级联的目标一律置 `cancelled`，不跟着父项变 `failed`。** 失败的是父项；子项是被
 *     放弃的，把它们记成失败会让失败预算与重试策略建立在一个假事实上（与 `job.ts` 里
 *     "取消不是失败"同一条理由）。
 */
import type {
  WaivableConstraint,
  WorkApplyResult,
  WorkId,
  WorkItem,
  WorkRejectionCode,
} from './types.js';
import { TERMINAL_WORK_STATUSES, WAIVABLE_CONSTRAINTS } from './types.js';

type Index = ReadonlyMap<WorkId, WorkItem>;

export function isTerminalStatus(status: WorkItem['status']): boolean {
  return TERMINAL_WORK_STATUSES.includes(status);
}

// ── 豁免 ──────────────────────────────────────────────────────────────────

/** 这一项身上有没有针对某条约束的豁免。**读的是 `waivers`，不是被豁免的那个字段**。 */
export function hasWaiver(entry: WorkItem, constraint: WaivableConstraint): boolean {
  return (entry.waivers ?? []).some((waiver) => waiver.constraint === constraint);
}

export function isWaivable(constraint: string): constraint is WaivableConstraint {
  return (WAIVABLE_CONSTRAINTS as readonly string[]).includes(constraint);
}

/** 这一项是不是一条**仍然作数**的必经约束（被豁免过就不作数了）。 */
export function blocksAsRequired(entry: WorkItem): boolean {
  return entry.required === true && !hasWaiver(entry, 'required');
}

// ── 同域后代 ──────────────────────────────────────────────────────────────

/**
 * 这一项之下**同一作用域**的非终态后代，按入参顺序给出。
 *
 * 两条边界值得写下来：
 *
 *  - **遇到异域的后代整棵剪掉**，不只是跳过它自己。作用域自上而下只会变窄，所以"同域"
 *    等价于"这条路径上没有跨过作用域边界"；剪整棵，是让规则与 D2 的读者无关性严丝合缝。
 *  - **已终结的中间项要穿过去**。历史数据里存在（本不变量落地之前写下的）"已终结的父 +
 *    活着的子"，剪在那里等于把这批活项永久留在树上。
 *
 * `seen` 同时兜住入参集合自带环的情形：环由建项那侧拦，但读盘可能读到一份坏数据，
 * 而在这里死循环会把整个进程挂住。
 */
export function openDescendantsOf(index: Index, source: WorkItem): readonly WorkItem[] {
  const out: WorkItem[] = [];
  const seen = new Set<WorkId>([source.id]);
  let frontier = new Set<WorkId>([source.id]);
  while (frontier.size > 0) {
    const next = new Set<WorkId>();
    for (const entry of index.values()) {
      if (
        entry.parentId === undefined ||
        !frontier.has(entry.parentId) ||
        seen.has(entry.id) ||
        entry.scope !== source.scope
      ) {
        continue;
      }
      seen.add(entry.id);
      next.add(entry.id);
      if (!isTerminalStatus(entry.status)) {
        out.push(entry);
      }
    }
    frontier = next;
  }
  return out;
}

// ── 级联 ──────────────────────────────────────────────────────────────────

function cascadeReason(source: WorkItem): string {
  // 来源必须出现在里面：没有它，被级联的项只剩一句"被取消了"，
  // 而没人答得出是谁取消的。机器可读的那一份走返回值的 `cascaded`。
  return `父项 ${source.id} 进入 ${source.status}，本项被级联收尾`;
}

export interface CascadeOutcome {
  readonly items: readonly WorkItem[];
  readonly cascaded: readonly WorkId[];
}

/**
 * 把 `source` 落地，并把它同域的非终态后代一并收尾。
 *
 * 受阻后代的受阻原因**一并清掉**：留着的话，用户稍后应答，自动恢复会据它把一个已被
 * 取消的项"恢复"回待办（`tree.ts` 文件头第 4 条纪律在这条新路径上同样适用）。
 */
export function cascadeCancel(
  items: readonly WorkItem[],
  index: Index,
  source: WorkItem,
): CascadeOutcome {
  const targets = openDescendantsOf(index, source);
  const reason = cascadeReason(source);
  const patched = new Map<WorkId, WorkItem>(
    targets.map((target) => [
      target.id,
      { ...target, status: 'cancelled' as const, blockReason: undefined, terminalReason: reason },
    ]),
  );
  return {
    items: items.map((entry) =>
      entry.id === source.id ? source : (patched.get(entry.id) ?? entry),
    ),
    cascaded: targets.map((target) => target.id),
  };
}

// ── 拒绝 ──────────────────────────────────────────────────────────────────

function rejectWith(
  code: WorkRejectionCode,
  message: string,
  openChildren: readonly WorkId[],
): WorkApplyResult {
  return { ok: false, code, message, details: { openChildren } };
}

/**
 * 这次「声称完成」立不立得住。
 *
 * 返回 `undefined` 表示放行——**放行不代表没有后代**：豁免过 `open-children` 的项带着
 * 未了结的后代进 `done` 是允许的，那些后代随后走级联收尾。
 */
export function completionProblem(
  open: readonly WorkItem[],
  source: WorkItem,
): WorkApplyResult | undefined {
  if (open.length === 0) {
    return undefined;
  }
  const ids = open.map((entry) => entry.id);
  if (!hasWaiver(source, 'open-children')) {
    return rejectWith(
      'open-children',
      `工作项 ${source.id}（${source.title}）之下还有未了结的同域后代 ${ids.join('、')}，因而不能置为 done；先把它们了结，或对 ${source.id} 调 work_waive（constraint=open-children）`,
      ids,
    );
  }
  // 豁免 `open-children` 说的是"这些收尾我认了"，不是"必经这件事我也认了"。
  // 让它顺手盖掉 `required`，`[必经]` 就在每一次父项收尾里静默失效了。
  const required = open.filter(blocksAsRequired).map((entry) => entry.id);
  return required.length === 0
    ? undefined
    : rejectWith(
        'required-pending',
        `工作项 ${source.id} 已豁免 open-children，但同域后代 ${required.join('、')} 是必经的且尚未完成；跳过一个必经项要对它单独调 work_waive（constraint=required）`,
        required,
      );
}

/** 父项已终结时，其下不得新增子项、也不得把已终结的子项重开。两条出路相同：先重开父项。 */
export function parentTerminalProblem(
  parent: WorkItem | undefined,
  child: Pick<WorkItem, 'id' | 'scope'>,
  action: string,
): WorkApplyResult | undefined {
  if (parent === undefined || !isTerminalStatus(parent.status) || parent.scope !== child.scope) {
    return undefined;
  }
  return {
    ok: false,
    code: 'parent-terminal',
    message: `父项 ${parent.id}（${parent.title}）已处于终态 ${parent.status}，不能在它下面${action} ${child.id}；先用 work_update 带 reopen=true 重开 ${parent.id}`,
    details: { conflictingId: parent.id },
  };
}
