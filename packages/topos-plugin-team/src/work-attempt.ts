import { sameWorkAssignee, type WorkItem } from '@topos/plugin-work';

export function sameTeamWorkAttempt(left: WorkItem, right: WorkItem): boolean {
  return (
    left.id === right.id &&
    left.lifecycleId === right.lifecycleId &&
    left.attempt === right.attempt &&
    sameWorkAssignee(left.assignee, right.assignee)
  );
}
