import type { WorkItem, WorkOperation } from './types.js';
import { sameWorkAssignee } from './work-assignee.js';

/** 条件更新只在权威记录仍匹配调用方观察到的完整前态时生效。 */
export function staleWorkUpdate(
  current: WorkItem,
  operation: Extract<WorkOperation, { kind: 'update' }>,
): boolean {
  const expectedHold = operation.ifHold === null ? undefined : operation.ifHold;
  const expectedLifecycleId =
    operation.ifLifecycleId === null ? undefined : operation.ifLifecycleId;
  const expectedAttempt = operation.ifAttempt === null ? undefined : operation.ifAttempt;
  return (
    (operation.ifStatus !== undefined && current.status !== operation.ifStatus) ||
    (operation.ifAssignee !== undefined &&
      !sameWorkAssignee(current.assignee, operation.ifAssignee)) ||
    (operation.ifHold !== undefined && current.hold !== expectedHold) ||
    (operation.ifLifecycleId !== undefined && current.lifecycleId !== expectedLifecycleId) ||
    (operation.ifAttempt !== undefined && current.attempt !== expectedAttempt)
  );
}
