/**
 * 增量的两端：把两份快照算成一帧增量（发送侧），把一帧增量并回状态（接收侧）。
 *
 * 两个函数都是纯函数，且**互为参照**：`applyWorkDelta(前, diffWorkItemViews(前, 后))`
 * 必须等于后。它们放在协议层而不是各自的宿主里，是因为增量的语义（"未提及"不等于
 * "被删除"、新增与变更为何分开）属于**线上契约**——每个消费者自己写一份 diff/apply，
 * 那份语义就会有几份互不相同的解释。
 */
import type { WorkDeltaEvent, WorkItemId, WorkItemView } from './view.js';
import { workDeltaEvent } from './view.js';

/** 受阻视图的相等判定。两侧都没有也算相等——"没卡住"是一个状态，不是缺数据。 */
function sameBlocked(a: WorkItemView['blocked'], b: WorkItemView['blocked']): boolean {
  if (a === undefined || b === undefined) {
    return a === b;
  }
  return a.kind === b.kind && a.ref === b.ref;
}

/**
 * 豁免列表的相等判定（协议次版本 10）。
 *
 * **"空列表"与"没写"判为相等**：两者说的是同一句话——"这里没有豁免过"。判成不同，
 * 每一次两端表示法不一致都会换来一帧内容为空的假增量。这与 `blocked` 的处置不一样，
 * 依据是形态而不是偏好：对象没有"空对象"这种自然的空形态，列表有。
 *
 * **逐条按序、逐字段比**：条数、顺序、约束、理由，任一处不同都算变化。理由也比，
 * 因为理由就是这条记录的全部内容——磨掉它，留下的是一条空留痕。
 */
function sameWaivers(a: WorkItemView['waivers'], b: WorkItemView['waivers']): boolean {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length) {
    return false;
  }
  return left.every((one, index) => {
    const other = right[index];
    return one.constraint === other?.constraint && one.reason === other.reason;
  });
}

/**
 * 依赖声明的相等判定（协议次版本 17）。
 *
 * **按元素逐个比，不比引用**：投影每一步都重新组装视图对象，同一份依赖每次都是一个新
 * 数组。用 `===` 比引用有两种坏法，而**短路成"没变"的那一种更要命**——只有依赖变化的
 * 项会被判成没变、增量帧根本不发，界面从此停在旧的依赖上，且现场看不出任何异常。
 *
 * **顺序算数**：声明顺序就是"此刻卡在谁"的取值顺序，同一份集合换个顺序，界面上那句话
 * 就换了一个人。因此重排是一次必须被看见的变化，不做集合意义上的比较。
 *
 * **"空列表"与"没写"判为相等**，与 `waivers` 同一条理由，依据也同样是形态而不是偏好：
 * 列表有自然的空形态，两者说的都是同一句话——"这一项不依赖谁"。
 */
function sameDependsOn(a: WorkItemView['dependsOn'], b: WorkItemView['dependsOn']): boolean {
  const left = a ?? [];
  const right = b ?? [];
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

/**
 * 逐字段比较，**不做深比较**。
 *
 * 用 `JSON.stringify` 对比看着省事，但它的结论取决于键的插入顺序——同一份内容
 * 换个组装顺序就会被判成"变了"，于是每步都发一帧假增量。逐字段的代价是新增字段时
 * 必须记得改这里，那条风险由 `test/wire/work-events.test.ts` 的字段覆盖面自检钉住。
 */
function sameWorkItemView(a: WorkItemView, b: WorkItemView): boolean {
  return (
    a.id === b.id &&
    a.parentId === b.parentId &&
    a.title === b.title &&
    a.detail === b.detail &&
    a.status === b.status &&
    a.scope === b.scope &&
    a.assignee === b.assignee &&
    /*
     * **改派必须被看见**（协议次版本 23）。漏掉这一栏的后果不是"少一个字段"，是
     * **整帧不发**：同一个团里两位成员的 `assignee` 完全相同（都是那个派发键），
     * 于是一次改派在上面那几栏里一个字都不变，`sameWorkItemView` 判"没变"，
     * 界面从此把那一项挂在前一个人名下且现场看不出任何异常。
     *
     * `dependsOn` 在这里翻过一次一模一样的车（`sameDependsOn` 那段注释记着），
     * 那次的形态是"每一层各自都有用例、整条链是断的"。
     */
    a.assigneeRef === b.assigneeRef &&
    // 展示身份同理：同一派发键下换了承接者，只有这一栏会变。
    a.performer?.ref === b.performer?.ref &&
    a.performer?.label === b.performer?.label &&
    sameBlocked(a.blocked, b.blocked) &&
    sameWaivers(a.waivers, b.waivers) &&
    sameDependsOn(a.dependsOn, b.dependsOn)
  );
}

function indexOf(items: readonly WorkItemView[]): ReadonlyMap<WorkItemId, WorkItemView> {
  return new Map(items.map((item) => [item.id, item]));
}

/**
 * 算出从 `previous` 到 `next` 的增量。
 *
 * **换了标识不算"改了一项"**，而是删一项加一项：标识是消费者用来定位那一行的唯一依据，
 * 悄悄换掉它等于让所有已发出的引用（焦点帧、依赖关系）指向一个不存在的东西。
 */
export function diffWorkItemViews(
  previous: readonly WorkItemView[],
  next: readonly WorkItemView[],
): WorkDeltaEvent {
  const before = indexOf(previous);
  const after = indexOf(next);
  const added: WorkItemView[] = [];
  const changed: WorkItemView[] = [];

  for (const item of next) {
    const old = before.get(item.id);
    if (old === undefined) {
      added.push(item);
    } else if (!sameWorkItemView(old, item)) {
      changed.push(item);
    }
  }

  const removed = previous.filter((item) => !after.has(item.id)).map((item) => item.id);

  return workDeltaEvent({ added, changed, removed });
}

/**
 * 失步的两种表现。它们**不是错误码，是证据**：收到它们说明本端手里那份已经过期，
 * 该做的是要一份基线（`reset` 的增量），而不是接着猜。
 */
export const WORK_DELTA_DESYNC_REASONS = ['unknown-item', 'duplicate-item'] as const;
export type WorkDeltaDesyncReason = (typeof WORK_DELTA_DESYNC_REASONS)[number];

export type WorkDeltaApplyResult =
  | { readonly ok: true; readonly items: readonly WorkItemView[] }
  /** `id` 是引出矛盾的那个标识——不带它，宿主连"哪儿对不上"都报不出来。 */
  | { readonly ok: false; readonly reason: WorkDeltaDesyncReason; readonly id: WorkItemId };

/**
 * 把一帧增量并回状态。
 *
 * **失步一律显式失败，绝不静默 upsert**：变更一个手里没有的项、或新增一个已经有的项，
 * 都是"两端对不上"的硬证据。悄悄补上去，那份错位就永远查不出来了——这与
 * `resume` 宁可报 `gap` 也不返回一段有洞的差量是同一条纪律。
 *
 * 应用顺序是**先删、再改、后加**：这样"删掉再用同一个标识加回来"这种帧也能成立，
 * 而顺序反过来会在中途撞上一次假的重复。
 */
export function applyWorkDelta(
  items: readonly WorkItemView[],
  event: WorkDeltaEvent,
): WorkDeltaApplyResult {
  // 基线先清空：它存在的意义就是从任意脏状态恢复，因此不与既有内容做任何比对。
  const base = event.reset === true ? [] : items;
  const removed = new Set(event.removed ?? []);
  const present = new Set(base.map((item) => item.id));

  for (const id of removed) {
    if (!present.has(id)) {
      return { ok: false, reason: 'unknown-item', id };
    }
  }
  const kept = base.filter((item) => !removed.has(item.id));
  const live = new Map(kept.map((item) => [item.id, item]));

  for (const item of event.changed ?? []) {
    if (!live.has(item.id)) {
      return { ok: false, reason: 'unknown-item', id: item.id };
    }
    live.set(item.id, item);
  }
  for (const item of event.added ?? []) {
    if (live.has(item.id)) {
      return { ok: false, reason: 'duplicate-item', id: item.id };
    }
    live.set(item.id, item);
  }

  // Map 保留插入顺序：既有项保持原位，新增项按到达顺序追加——
  // 顺序因此不必上线（协议里没有 order 字段），保序由帧的 seq 负责。
  return { ok: true, items: [...live.values()] };
}
