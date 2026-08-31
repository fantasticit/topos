import type { WorkItemView } from '@topos/core/protocol';
import type { UiActivity, UiDisplayIdentity, AssigneePresentation } from '@topos/ui-extension';
import { isDoneStatus, processState } from './view-helpers.js';

export interface DockRowInput {
  readonly id: string;
  readonly activity?: UiActivity | undefined;
  readonly displayIdentity?: UiDisplayIdentity | undefined;
}
export interface DockDepends {
  readonly count: number;
  readonly pending: number;
  readonly waitingFor?: string | undefined;
}
export interface DockProgress {
  readonly done: number;
  readonly total: number;
}
export interface DockItem {
  readonly rowId: string;
  readonly kind: string;
  readonly title: string;
  readonly kindLabel: string;
  readonly status?: string | undefined;
  readonly statusLabel?: string | undefined;
  readonly assignee?: string | undefined;
  readonly expert?: string | undefined;
  readonly tone: string;
  readonly icon: string;
  readonly priority: number;
  readonly workId?: string | undefined;
  readonly depends?: DockDepends | undefined;
}
export interface DockView {
  readonly items: readonly DockItem[];
  readonly progress: DockProgress;
}
const DEPENDENCY_BLOCK_KIND = 'awaiting-dependency';

const DEPENDENCY_WAIVED_CONSTRAINT = 'awaiting-dependency';

function dependencyRefOf(item: WorkItemView): string | undefined {
  return item.blocked?.kind === DEPENDENCY_BLOCK_KIND ? item.blocked.ref : undefined;
}

function satisfiedOnWire(dep: WorkItemView | undefined): boolean {
  if (dep === undefined) {
    return false;
  }
  return (
    dep.status === 'done' ||
    (dep.waivers ?? []).some((waiver) => waiver.constraint === DEPENDENCY_WAIVED_CONSTRAINT)
  );
}

function dependsOf(
  item: WorkItemView,
  byId: ReadonlyMap<string, WorkItemView>,
): DockDepends | undefined {
  const declared = item.dependsOn ?? [];
  const ref = dependencyRefOf(item);
  const unmet = declared.filter((id) => !satisfiedOnWire(byId.get(id)));
  // 没有声明的老项退到 `blocked.ref`——零期已经把它投影到界面，那是它唯一说得出的一条边。
  const byRef = ref === undefined ? 0 : 1;
  const count = declared.length > 0 ? declared.length : byRef;
  const pending = Math.max(unmet.length, byRef);
  if (pending === 0) {
    return undefined;
  }
  const waitingId = ref ?? unmet[0];
  const title = waitingId === undefined ? undefined : byId.get(waitingId)?.title;
  return {
    count,
    pending,
    ...(title === undefined || title === '' ? {} : { waitingFor: title }),
  };
}

function statusFields(status: string | undefined) {
  return status === undefined ? {} : { status, statusLabel: processState(status) };
}
function workIdOfRow(row: DockRowInput): string | undefined {
  return row.displayIdentity?.namespace === 'work-item' ? row.displayIdentity.key : undefined;
}
function dockItemOfRow(
  row: DockRowInput & { activity: UiActivity },
  item: WorkItemView | undefined,
  byId: ReadonlyMap<string, WorkItemView>,
): DockItem {
  const activity = row.activity;
  return {
    rowId: row.id,
    kind: activity.kind ?? 'extension',
    title: activity.title,
    kindLabel: activity.label,
    tone: activity.tone ?? 'slate',
    icon: activity.icon ?? 'list-checks',
    priority: row.displayIdentity?.priority ?? 0,
    ...statusFields(item?.status ?? activity.status),
    assignee: item?.assignee ?? activity.assignee,
    expert: activity.agent,
    workId: workIdOfRow(row),
    depends: item === undefined ? undefined : dependsOf(item, byId),
  };
}
function dockItemOfWork(
  item: WorkItemView,
  byId: ReadonlyMap<string, WorkItemView>,
  presentation?: AssigneePresentation,
): DockItem {
  return {
    rowId: `@topos/plugin-work:task:${item.id}`,
    kind: presentation?.kind ?? 'task',
    kindLabel: presentation?.kind === undefined ? '工作项' : presentation.label,
    title: item.title,
    tone: presentation?.tone ?? 'green',
    icon: presentation?.icon ?? 'list-checks',
    priority: 0,
    ...statusFields(item.status),
    assignee: item.assignee,
    workId: item.id,
    depends: dependsOf(item, byId),
  };
}
/** 全集决定进度；插件提供身份，工作项事实优先，未知扩展不需要中央分支。 */
export function activeDockViewOf(
  rows: readonly DockRowInput[],
  tree: readonly WorkItemView[],
  assignee?: (key: string) => AssigneePresentation | undefined,
): DockView {
  const byId = new Map(tree.map((item) => [item.id, item]));
  const covered = new Set<string>();
  const items: DockItem[] = [];
  const seenAt = new Map<string, number>();
  for (const row of rows) {
    if (row.activity === undefined) {
      continue;
    }
    const workId = workIdOfRow(row);
    const item = workId === undefined ? undefined : byId.get(workId);
    if (item !== undefined) {
      covered.add(item.id);
    }
    if (isDoneStatus(item?.status ?? row.activity.status)) {
      continue;
    }
    const next = dockItemOfRow({ ...row, activity: row.activity }, item, byId);
    const at = workId === undefined ? undefined : seenAt.get(workId);
    if (at === undefined) {
      if (workId !== undefined) {
        seenAt.set(workId, items.length);
      }
      items.push(next);
    } else if ((items[at]?.priority ?? -Infinity) < next.priority) {
      items[at] = next;
    }
  }
  for (const item of tree) {
    if (!covered.has(item.id) && !isDoneStatus(item.status)) {
      items.push(dockItemOfWork(item, byId, assignee?.(item.assignee)));
    }
  }
  return {
    items,
    progress: { done: tree.filter((item) => item.status === 'done').length, total: tree.length },
  };
}
export function activeDockItemsOf(rows: readonly DockRowInput[]): readonly DockItem[] {
  return activeDockViewOf(rows, []).items;
}
