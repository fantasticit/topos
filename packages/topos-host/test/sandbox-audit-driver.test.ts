import { describe, expect, it, vi } from 'vitest';
import { holdDriver, openWorkspace, provisionModel, withHost } from '@/../test/support.js';
import type { RunDriver } from '@/host.js';
import { drainAfterRun } from '@/run-queue.js';

describe('沙箱模式治理审计', () => {
  it('治理审计失败时不进入运行驱动，不以可用性为由绕过审计', async () => {
    const driver = vi.fn(async () => undefined);
    await withHost(
      async (host) => {
        await openWorkspace(host, 'workspace-a');
        await host.createSession('session-a', 'workspace-a');
        await provisionModel(host);
        const failure = vi
          .spyOn(host.security, 'noteGovernance')
          .mockRejectedValueOnce(new Error('审计不可写'));
        await expect(host.submit('session-a', '检查', 'danger-full-access')).rejects.toThrow();
        expect(driver).not.toHaveBeenCalled();
        expect([host.runBudget.active, host.runBudget.full]).toEqual([0, false]);
        expect(host.sessions.dispatchingIdOf('session-a')).toBeUndefined();
        await host.submit('session-a', '重试', 'danger-full-access');
        expect(driver).toHaveBeenCalledTimes(1);
        failure.mockRestore();
      },
      { driver },
    );
  });

  it('排队时不提前重复审计，取得并发格后才记录这一轮', async () => {
    const held = holdDriver();
    await withHost(
      async (host) => {
        await openWorkspace(host, 'workspace-a');
        await host.createSession('session-a', 'workspace-a');
        await host.createSession('session-b', 'workspace-a');
        await provisionModel(host);
        const governance = vi.spyOn(host.security, 'noteGovernance');

        void host.submit('session-a', '第一句', 'read-only');
        await vi.waitFor(() => expect(held.started).toEqual(['session-a']));
        await host.submit('session-b', '第二句', 'read-only');
        expect(governance).toHaveBeenCalledTimes(1);

        held.finish('session-a');
        await vi.waitFor(() => expect(held.started).toEqual(['session-a', 'session-b']));
        expect(governance).toHaveBeenCalledTimes(2);
        held.finish('session-b');
      },
      { driver: held.driver, maxConcurrentRuns: 1 },
    );
  });

  it('审计等待期间同一会话的第二次提交仍然排队', async () => {
    const started: string[] = [];
    const finishers = new Map<string, () => void>();
    let live = 0;
    let peak = 0;
    const driver: RunDriver = async (host, submit) => {
      host.runBudget.acquire(submit.budgetLease);
      started.push(submit.text);
      live += 1;
      peak = Math.max(peak, live);
      host.sessions.setPhase(submit.sessionId, 'running', { runId: submit.text, lastSeq: 0 });
      await new Promise<void>((resolve) => {
        finishers.set(submit.text, () => {
          live -= 1;
          host.runBudget.release(submit.budgetLease);
          host.emitStatus(submit.sessionId, 'idle');
          drainAfterRun(host, submit.sessionId);
          resolve();
        });
      });
    };

    await withHost(
      async (host) => {
        await openWorkspace(host, 'workspace-a');
        await host.createSession('session-a', 'workspace-a');
        await provisionModel(host);
        let auditing = 0;
        let releaseAudit = (): void => undefined;
        const auditGate = new Promise<void>((resolve) => {
          releaseAudit = resolve;
        });
        const noteGovernance = host.security.noteGovernance.bind(host.security);
        host.security.noteGovernance = async (...args) => {
          await noteGovernance(...args);
          auditing += 1;
          await auditGate;
        };

        void host.submit('session-a', '第一句', 'read-only');
        await vi.waitFor(() => expect(auditing).toBe(1));
        void host.submit('session-a', '第二句', 'read-only');
        await vi.waitFor(() =>
          expect(auditing >= 2 || host.sessions.queueOf('session-a').length === 1).toBe(true),
        );
        const snapshot = [auditing, host.sessions.queueOf('session-a').map((one) => one.text)];
        releaseAudit();

        await vi.waitFor(() => expect(started.length).toBeGreaterThanOrEqual(1));
        finishers.get('第一句')?.();
        finishers.get('第二句')?.();
        await vi.waitFor(() => expect(started).toHaveLength(2));
        finishers.get('第二句')?.();

        expect(snapshot).toEqual([1, ['第二句']]);
        expect([started, peak]).toEqual([['第一句', '第二句'], 1]);
      },
      { driver, maxConcurrentRuns: 2 },
    );
  });
});
