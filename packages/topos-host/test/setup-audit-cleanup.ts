import { afterEach, vi } from 'vitest';

const { auditCleanup } = vi.hoisted(() => ({ auditCleanup: [] as Promise<void>[] }));

vi.mock('@topos/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@topos/core')>();
  return {
    ...core,
    createSecurityAuditStore: (...args: Parameters<typeof core.createSecurityAuditStore>) => {
      const store = core.createSecurityAuditStore(...args);
      const cleanupExpired = store.cleanupExpired;
      store.cleanupExpired = () => {
        const pending = cleanupExpired();
        auditCleanup.push(pending);
        return pending;
      };
      return store;
    },
  };
});

export async function waitForAuditCleanup(): Promise<void> {
  const results = await Promise.allSettled(auditCleanup.splice(0));
  const failures = results.flatMap((one) => (one.status === 'rejected' ? [one.reason] : []));
  if (failures.length > 0) {
    throw new AggregateError(failures, '测试审计清理失败');
  }
}

afterEach(waitForAuditCleanup);
