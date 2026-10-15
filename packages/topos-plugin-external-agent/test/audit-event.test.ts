import { describe, expect, it } from 'vitest';

import { externalAuditEvent, type ExternalTask } from '@/index.js';

describe('外部 Agent 审计载荷', () => {
  it.each([
    ['task.authorization.requested', 'approved', 'approval.requested'],
    ['task.authorization.resolved', 'denied', 'approval.resolved'],
    ['task.execution.finished', 'succeeded', 'execution.resolved'],
    ['task.execution.finished', 'failed', 'execution.resolved'],
  ] as const)('%s / %s 映射到 %s', (action, outcome, type) => {
    const event = externalAuditEvent(task, action, outcome);

    expect(event).toMatchObject({
      type,
      sessionId: 'owner',
      workspaceId: 'workspace',
      toolName: 'external_agent_dispatch',
      resourceKind: 'external-agent',
      actionSummary: action,
      targetSummary: '/project',
      rawInput: {
        taskId: 'task',
        agent: 'Claude Code',
        permission: 'unrestricted-task',
      },
    });
    expect(event).toMatchObject(
      outcome === 'approved' || outcome === 'denied'
        ? { decision: outcome }
        : { execution: { status: outcome } },
    );
  });
});

const task = {
  id: 'task',
  ownerSessionId: 'owner',
  workspaceId: 'workspace',
  permission: 'unrestricted-task',
  directory: { cwd: '/project' },
  profile: { name: 'Claude Code' },
} as ExternalTask;
