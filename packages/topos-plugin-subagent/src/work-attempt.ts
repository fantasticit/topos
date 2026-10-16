import { sameWorkAssignee, type WorkItem } from '@topos/plugin-work';

/** 交给专家的任务说明：标题是这一步要做什么，补充说明（若有）原样附在后面。 */
export function subagentTaskOf(item: WorkItem): string {
  const detail = item.detail?.trim() ?? '';
  return detail === '' ? item.title : `${item.title}\n\n${detail}`;
}

/** 树上那一项此刻仍是交来的那一次执行尝试（进行中、同一轮、同一持有者、同一位专家）。 */
export function sameInFlightAttempt(current: WorkItem | undefined, item: WorkItem): boolean {
  return (
    current !== undefined &&
    current.status === 'in_progress' &&
    current.attempt === item.attempt &&
    current.lifecycleId === item.lifecycleId &&
    sameWorkAssignee(current.assignee, item.assignee)
  );
}
