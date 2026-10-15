import type { WorkItem, WorkOperation } from './types.js';

/** 更新操作里那些“给了才改”的字段；条件字段不会进入落盘补丁。 */
export function workUpdatePatch(
  operation: Extract<WorkOperation, { kind: 'update' }>,
): Partial<WorkItem> {
  const patch: Record<string, unknown> = {};
  if (operation.parentId !== undefined) {
    patch.parentId = operation.parentId === null ? undefined : operation.parentId;
  }
  if (operation.parallelChildren !== undefined) {
    patch.parallelChildren = operation.parallelChildren;
  }
  if (operation.hold !== undefined) {
    patch.hold = operation.hold;
  }
  if (operation.title !== undefined) {
    patch.title = operation.title;
  }
  if (operation.detail !== undefined) {
    patch.detail = operation.detail;
  }
  if (operation.assignee !== undefined) {
    patch.assignee = operation.assignee;
  }
  if (operation.outputLocator !== undefined) {
    patch.outputLocator = operation.outputLocator;
  }
  if (operation.terminalReason !== undefined) {
    patch.terminalReason = operation.terminalReason;
  }
  if (operation.startedAt !== undefined) {
    patch.startedAt = operation.startedAt;
  }
  if (operation.lifecycleId !== undefined) {
    patch.lifecycleId = operation.lifecycleId;
  }
  return patch as Partial<WorkItem>;
}
