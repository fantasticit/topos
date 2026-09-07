import { describe, expect, it } from 'vitest';

import { foldSessionApprovalRules } from '@/session/approval';
import { isModelVisible, type SessionEvent } from '@/session/types';

describe('session/approval-events', () => {
  it('审批摘要不进入模型历史，并能从 resolved 事件恢复会话规则', () => {
    const events: readonly SessionEvent[] = [
      {
        type: 'approval.requested',
        approvalId: 'approval-1',
        auditId: 'audit-1',
        callId: 'call-1',
        toolName: 'Write',
        actionSummary: '写入报告目录',
        mode: 'strict',
        modeSource: 'workspace-override',
      },
      {
        type: 'approval.resolved',
        approvalId: 'approval-1',
        auditId: 'audit-1',
        decision: 'allowed-once',
        source: 'user',
        candidateId: 'session-path',
        actualScope: {
          kind: 'path',
          root: 'C:\\workspace\\reports',
          access: 'write',
        },
        ruleScope: 'session',
      },
    ];

    expect(events.map(isModelVisible)).toEqual([false, false]);
    expect(foldSessionApprovalRules(events)).toMatchObject([
      {
        id: 'approval-1',
        effect: 'allow',
        scope: 'session',
        matcher: { kind: 'path', root: 'C:\\workspace\\reports', access: 'write' },
      },
    ]);
    expect(JSON.stringify(events)).not.toContain('secret');
  });

  it('审计失败后的补偿事件会撤销刚创建的会话规则', () => {
    const matcher = { kind: 'path', root: 'C:\\workspace\\reports', access: 'write' } as const;
    const events: readonly SessionEvent[] = [
      {
        type: 'approval.resolved',
        approvalId: 'approval-1',
        auditId: 'audit-1',
        decision: 'allowed-once',
        source: 'user',
        matchedRuleId: 'rule-1',
        actualScope: matcher,
        ruleScope: 'session',
        ruleActive: true,
      },
      {
        type: 'approval.resolved',
        approvalId: 'approval-1',
        auditId: 'audit-1',
        decision: 'rejected',
        source: 'audit-failure',
        matchedRuleId: 'rule-1',
        actualScope: matcher,
        ruleScope: 'session',
        ruleActive: false,
      },
    ];

    expect(foldSessionApprovalRules(events)).toEqual([]);
  });
});
