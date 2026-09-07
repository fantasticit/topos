import { expect, it, vi } from 'vitest';
import { createApprovalAuditRuntime } from '@/security/approval-audit';
import type { ApprovalAuditRuntime, ApprovalOutcome } from '@/security/types';
import type { SecurityAuditStore } from '@/security/security-audit';
import type { SessionLog } from '@/session/log';

it.each(['single', 'multiple'] as const)(
  '请求不伪造匹配过程，拒绝记录保留实际目标与 %s 规则来源',
  async (kind) => {
    const append = vi.fn<SecurityAuditStore['append']>().mockResolvedValue();
    const sessionAppend = vi.fn().mockResolvedValue([]);
    const runtime = createApprovalAuditRuntime({
      audit: { append } as unknown as SecurityAuditStore,
      session: { sessionId: 's', append: sessionAppend } as unknown as SessionLog,
      workspaceId: 'w',
      ids: () => 'audit',
      now: () => 1,
    });
    const target = { kind: 'network', protocol: 'https', host: 'localhost', port: 9443 } as const;
    await runtime.requested({
      context: { approvalId: 'a', callId: 'c', toolName: 'T', input: { secret: 'original' } },
      policy: { effect: 'external', target, mode: 'standard', modeSource: 'user-default' },
    } as Parameters<ApprovalAuditRuntime['requested']>[0]);
    expect(append.mock.calls[0]?.[0].chain).toBeUndefined();
    await runtime.resolved({
      approvalId: 'a',
      auditId: 'audit',
      callId: 'c',
      toolName: 'T',
      decision: 'rejected',
      decisionSource: 'deny-rule',
      ...(kind === 'single' ? { matchedRuleId: 'denial' } : { matchedRuleIds: ['denial'] }),
      evaluatedTarget: target,
      cause: 'not-required',
      input: {},
      reason: '',
      violation: undefined,
    } as ApprovalOutcome);
    expect(append.mock.calls[1]?.[0]).toMatchObject({
      targetMatcher: target,
      decisionSource: 'deny-rule',
      ...(kind === 'single' ? { matchedRuleId: 'denial' } : { matchedRuleIds: ['denial'] }),
    });
    expect(append.mock.calls[1]?.[0].chain).toHaveLength(2);
    expect(JSON.stringify(sessionAppend.mock.calls)).not.toContain('original');
  },
);
