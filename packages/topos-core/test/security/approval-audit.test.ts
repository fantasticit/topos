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
      modelText: 'model-side',
      userText: 'user-side',
      reason: 'model-side',
      violation: undefined,
    } as ApprovalOutcome);
    // 审计记录是给人看的：带给人的那份，不带给模型的那份。
    expect(append.mock.calls[1]?.[0].actionSummary).toContain('user-side');
    expect(append.mock.calls[1]?.[0].actionSummary).not.toContain('model-side');
    expect(append.mock.calls[1]?.[0]).toMatchObject({
      targetMatcher: target,
      decisionSource: 'deny-rule',
      ...(kind === 'single' ? { matchedRuleId: 'denial' } : { matchedRuleIds: ['denial'] }),
    });
    expect(append.mock.calls[1]?.[0].chain).toHaveLength(2);
    expect(JSON.stringify(sessionAppend.mock.calls)).not.toContain('original');
  },
);

it('审批结局记录从请求到裁决的真实等待时长', async () => {
  const auditAppend = vi.fn<SecurityAuditStore['append']>().mockResolvedValue();
  const sessionAppend = vi.fn().mockResolvedValue([]);
  const times = [100, 375];
  const runtime = createApprovalAuditRuntime({
    audit: { append: auditAppend } as unknown as SecurityAuditStore,
    session: { sessionId: 's', append: sessionAppend } as unknown as SessionLog,
    workspaceId: 'w',
    ids: () => 'audit',
    now: () => times.shift() ?? 375,
  });
  const target = { kind: 'network', protocol: 'https', host: 'localhost', port: 9443 } as const;
  await runtime.requested({
    context: { approvalId: 'a', callId: 'c', toolName: 'Bash', input: { command: 'pnpm test' } },
    policy: { effect: 'external', target, mode: 'standard', modeSource: 'user-default' },
    violation: undefined,
  } as Parameters<ApprovalAuditRuntime['requested']>[0]);
  await runtime.resolved({
    approvalId: 'a',
    auditId: 'audit',
    callId: 'c',
    toolName: 'Bash',
    decision: 'allowed-once',
    decisionSource: 'user',
    evaluatedTarget: target,
    cause: 'answered',
    input: {},
    modelText: '',
    userText: '',
    reason: '',
    violation: undefined,
  } as ApprovalOutcome);

  expect(sessionAppend.mock.calls[1]?.[0]).toEqual([
    expect.objectContaining({
      type: 'approval.resolved',
      approvalId: 'a',
      at: 375,
      durationMs: 275,
    }),
  ]);
});
