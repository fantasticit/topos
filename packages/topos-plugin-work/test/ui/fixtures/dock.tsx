import type { WorkItemView } from '@topos/core/protocol';
import type { AssigneePresentation } from '@topos/ui-extension';
import { ActiveDock as Panel } from '@/ui/ActiveDock.js';
import { TaskListCard as Tasks } from '@/ui/TaskListCard.js';
import { activeDockViewOf as viewOf, type DockRowInput } from '@/ui/active-dock.js';
export type { DockItem } from '@/ui/active-dock.js';

/** 迁移用例的输入样本适配器；公开接口只有 activity/displayIdentity，生产代码不读旧字段。 */
export interface GuiRow {
  readonly id: string;
  readonly kind: string;
  readonly seq?: number;
  readonly frozen?: boolean;
  readonly preview?: string | undefined;
  readonly name?: string | undefined;
  readonly expert?: string | undefined;
  readonly status?: string | undefined;
  readonly assignee?: string | undefined;
  readonly text?: string | undefined;
  readonly startedAt?: number | undefined;
  readonly finishedAt?: number | undefined;
}
export const ASSIGNEE_LABELS = { 'topos.team.member': '团队成员' };
export const PROCESS_KIND_LABELS = { subagent: '子代理', workflow: '流程' };
const LABELS: Record<string, string> = {
  task: '工作项',
  subagent: PROCESS_KIND_LABELS.subagent,
  member: ASSIGNEE_LABELS['topos.team.member'],
  workflow: PROCESS_KIND_LABELS.workflow,
};
export function assignee(key: string): AssigneePresentation | undefined {
  if (key === 'topos.team.member' || key === 'member') {
    return { kind: 'member', label: LABELS.member!, tone: 'teal' };
  }
  if (key === 'topos.subagent' || key === 'subagent') {
    return { kind: 'subagent', label: LABELS.subagent!, tone: 'violet' };
  }
  return undefined;
}
export function dockRow(row: GuiRow): DockRowInput {
  const label = LABELS[row.kind];
  if (label === undefined) {
    return { id: row.id };
  }
  let workId: string | undefined;
  if (row.kind === 'task' && row.id.startsWith('@topos/plugin-work:task:')) {
    workId = row.id.slice('@topos/plugin-work:task:'.length);
  } else if (row.kind === 'subagent' && row.id.startsWith('subagent-')) {
    workId = row.id.slice(9);
  } else if (row.kind === 'member' && row.id.startsWith('member::')) {
    workId = row.id.split('::').slice(2).join('::');
  }
  return {
    id: row.id,
    activity: {
      kind: row.kind,
      label,
      title: row.kind === 'member' ? row.name || label : row.preview || row.name || label,
      status: row.status,
      assignee: row.assignee,
      agent: row.expert,
      tone: 'green',
      icon: 'list-checks',
    },
    displayIdentity:
      workId === undefined
        ? undefined
        : { namespace: 'work-item', key: workId, priority: row.kind === 'task' ? 0 : 10 },
  };
}
export function activeDockViewOf(rows: readonly GuiRow[], tree: readonly WorkItemView[]) {
  return viewOf(rows.map(dockRow), tree, assignee);
}
export function activeDockItemsOf(rows: readonly GuiRow[]) {
  return activeDockViewOf(rows, []).items;
}
export function ActiveDock(props: { rows: readonly GuiRow[]; tree?: readonly WorkItemView[] }) {
  return (
    <Panel {...props} rows={props.rows.map(dockRow)} services={{ presentation: { assignee } }} />
  );
}
export function TaskListCard(props: { rows: readonly GuiRow[] }) {
  return (
    <Tasks
      rows={props.rows.map((row) => ({
        ...row,
        workId: row.id.slice('@topos/plugin-work:task:'.length),
        preview: row.preview ?? '',
        frozen: row.frozen ?? false,
      }))}
      services={{ presentation: { assignee } }}
    />
  );
}
