import type {
  UiOwnedRow,
  UiProjectedRow,
  UiProjectionContext,
  UiRowMutation,
} from '@topos/ui-extension';

export const owner = '@topos/plugin-work';

export interface TaskView {
  readonly id: string;
  readonly workId: string;
  readonly preview: string;
  readonly text?: string | undefined;
  readonly status?: string | undefined;
  readonly assignee?: string | undefined;
  readonly parentId?: string | undefined;
  readonly blockedKind?: string | undefined;
  readonly blockedRef?: string | undefined;
  readonly focused?: boolean | undefined;
  readonly frozen: boolean;
}

const taskId = (id: string) => `${owner}:task:${id}`;
const stringOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

function objectsOf(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> => typeof item === 'object' && item !== null,
      )
    : [];
}

function taskOf(item: Record<string, unknown>): TaskView | undefined {
  if (typeof item.id !== 'string' || typeof item.title !== 'string') {
    return undefined;
  }
  const status = stringOf(item.status);
  const blocked =
    typeof item.blocked === 'object' && item.blocked !== null
      ? (item.blocked as Record<string, unknown>)
      : {};
  return {
    id: taskId(item.id),
    workId: item.id,
    preview: item.title,
    text: stringOf(item.detail),
    status,
    assignee: stringOf(item.assignee),
    parentId: stringOf(item.parentId),
    blockedKind: stringOf(blocked.kind),
    ...(typeof blocked.ref === 'string' ? { blockedRef: blocked.ref } : {}),
    frozen: status === 'done' || status === 'failed' || status === 'cancelled',
  };
}

function projected(task: TaskView): UiProjectedRow {
  return {
    id: task.id,
    kind: 'extension',
    text: task.preview,
    payload: task,
    status: task.status,
    frozen: task.frozen,
    group: 'tasks',
    displayIdentity: { namespace: 'work-item', key: task.workId, priority: 0 },
    references: [{ namespace: 'workTitle', key: task.workId, label: task.preview }],
    activity: {
      assignee: task.assignee,
      kind: 'task',
      title: task.preview,
      label: '任务',
      status: task.status,
      tone: 'green',
      icon: 'list-checks',
    },
  };
}

function focusRows(rows: readonly UiOwnedRow[], id: unknown): readonly UiRowMutation[] {
  return rows
    .filter((row) => row.id.startsWith(`${owner}:task:`))
    .map((row) => ({
      op: 'upsert',
      row: projected({
        ...(row.payload as TaskView),
        focused: id !== '' && row.id === taskId(String(id)),
      }),
    }));
}

/** 基线只对齐已出现项；跨插件的展示去重由宿主通用 displayIdentity 完成。 */
export function projectWork(
  event: Readonly<Record<string, unknown>>,
  context: UiProjectionContext,
): readonly UiRowMutation[] {
  if (event.type === 'work.focus') {
    return focusRows(context.ownedRows, event.id);
  }
  if (event.type !== 'work.delta') {
    return [];
  }
  const changes: UiRowMutation[] = [];
  const existing = new Set(context.ownedRows.map((row) => row.id));
  const added = objectsOf(event.added);
  if (event.reset === true) {
    const keep = new Set(added.map((item) => taskId(String(item.id))));
    for (const row of context.ownedRows) {
      if (row.id.startsWith(`${owner}:task:`) && !keep.has(row.id)) {
        changes.push({ op: 'remove', id: row.id });
      }
    }
  }
  for (const [items, aligning] of [
    [added, event.reset === true],
    [objectsOf(event.changed), false],
  ] as const) {
    for (const item of items) {
      const task = taskOf(item);
      if (task !== undefined && (!aligning || existing.has(task.id))) {
        changes.push({ op: 'upsert', row: projected(task) });
      }
    }
  }
  for (const id of Array.isArray(event.removed) ? event.removed : []) {
    if (typeof id === 'string') {
      changes.push({ op: 'remove', id: taskId(id) });
    }
  }
  return changes;
}
