import { describe, expect, it, vi } from 'vitest';
import type { ApprovalRule } from '@topos/core/protocol';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import {
  setHighRiskApproval,
  setApprovalRuleEnabled,
  saveApprovalRule,
  exportSecurityAudit,
  purgeAudit,
} from '@/features/security/data/security-commands.js';

const rule: ApprovalRule = {
  id: 'denied',
  effect: 'deny',
  scope: 'user',
  enabled: true,
  matcher: { kind: 'path', root: '/protected', access: 'write' },
  createdAt: '2026-09-05T00:00:00Z',
};

describe('安全中心显式确认传递', () => {
  it('默认调用不伪造用户确认，仅明确确认的调用传 true', async () => {
    const call = vi.fn<HostBridge['call']>(async () => ({ path: 'C:\\private\\audit.jsonl' }));
    const bridge = { call } as unknown as HostBridge;
    await setHighRiskApproval(bridge, '', true);
    await setApprovalRuleEnabled(bridge, '', rule, false);
    await saveApprovalRule(bridge, '', { ...rule, effect: 'allow' });
    await exportSecurityAudit(bridge, '', 'jsonl');
    await purgeAudit(bridge, '2026-09-01', '2026-09-02');
    expect(
      call.mock.calls.every((args) => (args[1] as Record<string, unknown>)['confirmed'] !== true),
    ).toBe(true);
    await setHighRiskApproval(bridge, '', true, true);
    expect(call).toHaveBeenLastCalledWith(
      'security.settings.update',
      expect.objectContaining({ confirmed: true }),
    );
  });
});
