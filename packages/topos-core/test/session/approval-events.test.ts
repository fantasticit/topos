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

  it('会话规则带上产生它的那件工具：同一审批编号的请求事件里的工具名', () => {
    const matcher = { kind: 'exact-call', toolId: 'sample_tool_a', inputHash: 'h1' } as const;
    const requested = (approvalId: string, toolName: string): SessionEvent => ({
      type: 'approval.requested',
      approvalId,
      auditId: `audit-${approvalId}`,
      callId: `call-${approvalId}`,
      toolName,
      actionSummary: '示例',
      mode: 'standard',
      modeSource: 'user-default',
    });
    const granted = (approvalId: string, ruleId: string): SessionEvent => ({
      type: 'approval.resolved',
      approvalId,
      auditId: `audit-${approvalId}`,
      decision: 'allowed-once',
      source: 'user',
      matchedRuleId: ruleId,
      actualScope: matcher,
      ruleScope: 'session',
      ruleActive: true,
    });
    const events: readonly SessionEvent[] = [
      requested('approval-a', 'sample_tool_a'),
      granted('approval-a', 'rule-a'),
      requested('approval-b', 'sample_tool_b'),
      granted('approval-b', 'rule-b'),
      // 没有对应请求事件的裁决：规则照样成立，只是答不出来源。
      granted('approval-orphan', 'rule-orphan'),
    ];

    const rules = foldSessionApprovalRules(events);
    expect(rules.map((rule) => [rule.id, rule.origin?.toolName])).toEqual([
      ['rule-a', 'sample_tool_a'],
      ['rule-b', 'sample_tool_b'],
      ['rule-orphan', undefined],
    ]);
  });

  it('撤销事件不需要对应的请求事件：另起审批编号、同一规则标识即可收回', () => {
    const matcher = { kind: 'exact-call', toolId: 'sample_tool_a', inputHash: 'h1' } as const;
    const events: readonly SessionEvent[] = [
      {
        type: 'approval.requested',
        approvalId: 'approval-1',
        auditId: 'audit-1',
        callId: 'call-1',
        toolName: 'sample_tool_a',
        actionSummary: '示例',
        mode: 'standard',
        modeSource: 'user-default',
      },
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
        approvalId: 'revoke-1',
        auditId: 'audit-revoke-1',
        decision: 'rejected',
        source: 'user',
        matchedRuleId: 'rule-1',
        actualScope: matcher,
        ruleScope: 'session',
        ruleActive: false,
      },
    ];

    expect(foldSessionApprovalRules(events)).toEqual([]);
  });
});
