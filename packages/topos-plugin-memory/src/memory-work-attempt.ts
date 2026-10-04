import { sameWorkAssignee, type WorkAssignee, type WorkItem } from '@topos/plugin-work';

import { MEMORY_PROPOSAL_ASSIGNEE_KIND } from './organizer.js';

function attemptAssigneeOf(assignee: WorkAssignee): WorkAssignee {
  if (assignee.kind !== 'extension' || assignee.extKind !== MEMORY_PROPOSAL_ASSIGNEE_KIND) {
    return assignee;
  }
  const params = { ...assignee.params };
  delete params.proposals;
  return { ...assignee, params };
}

export function sameMemoryWorkAttempt(left: WorkItem, right: WorkItem): boolean {
  return (
    left.id === right.id &&
    left.lifecycleId === right.lifecycleId &&
    left.attempt === right.attempt &&
    sameWorkAssignee(attemptAssigneeOf(left.assignee), attemptAssigneeOf(right.assignee))
  );
}
