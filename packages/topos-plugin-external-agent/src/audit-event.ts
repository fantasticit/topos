import type { SecurityAuditEvent } from '@topos/core';

import type { ExternalTask } from './task-types.js';
import { EXTERNAL_DISPATCH_TOOL_NAME } from './tools.js';

export type ExternalAuditOutcome = 'approved' | 'denied' | 'succeeded' | 'failed';

/** 外部任务的领域审计载荷；组合根只补事件标识、时刻并选择自己的存储入口。 */
export function externalAuditEvent(
  task: ExternalTask,
  action: string,
  outcome: ExternalAuditOutcome,
): Omit<SecurityAuditEvent, 'id' | 'at'> {
  return {
    type: auditType(action, outcome),
    sessionId: task.ownerSessionId,
    workspaceId: task.workspaceId,
    toolName: EXTERNAL_DISPATCH_TOOL_NAME,
    resourceKind: 'external-agent',
    actionSummary: action,
    targetSummary: task.directory.cwd,
    rawInput: { taskId: task.id, agent: task.profile.name, permission: task.permission },
    ...(outcome === 'approved' || outcome === 'denied'
      ? { decision: outcome }
      : { execution: { status: outcome } }),
  };
}

function auditType(action: string, outcome: ExternalAuditOutcome): SecurityAuditEvent['type'] {
  if (action.endsWith('authorization.requested')) {
    return 'approval.requested';
  }
  return outcome === 'approved' || outcome === 'denied'
    ? 'approval.resolved'
    : 'execution.resolved';
}
