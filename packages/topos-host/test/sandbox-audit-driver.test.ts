import { describe, expect, it, vi } from 'vitest';
import { withSandboxAudit } from '@/sandbox-audit-driver.js';
import { openWorkspace, withHost } from '@/../test/support.js';

describe('沙箱模式治理审计', () => {
  it('治理审计失败时不进入运行驱动，不以可用性为由绕过审计', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'workspace-a');
      await host.createSession('session-a', 'workspace-a');
      const driver = vi.fn(async () => undefined);
      const failure = vi
        .spyOn(host.security, 'noteGovernance')
        .mockRejectedValueOnce(new Error('审计不可写'));
      await expect(
        withSandboxAudit(driver)(host, {
          sessionId: 'session-a',
          text: '检查',
          at: Date.now(),
          sandboxMode: 'danger-full-access',
        }),
      ).rejects.toThrow();
      expect(driver).not.toHaveBeenCalled();
      failure.mockRestore();
    });
  });
});
