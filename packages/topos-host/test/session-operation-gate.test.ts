import { expect, it, vi } from 'vitest';
import { assertHistoryIdle } from '@/history/history-preview.js';
import { drainAfterRun } from '@/run-queue.js';
import {
  serializeSessionOperation,
  serializeSessionPreparation,
} from '@/session-operation-gate.js';
import type { ToposHost } from '@/host.js';
import { withPreferenceHost } from '@test/preferences-fixture.js';
import { drainingDriver, provisionModel } from '@test/support.js';
it('同任务输入准备与历史操作串行，失败释放后继，不同任务不互相阻塞', async () => {
  const host = {} as ToposHost;
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const seen: string[] = [];
  const first = serializeSessionOperation(host, 'a', async () => {
    seen.push('a-start');
    await barrier;
    seen.push('a-end');
  });
  const second = serializeSessionOperation(host, 'a', async () => {
    seen.push('a-second');
  });
  await serializeSessionOperation(host, 'b', async () => {
    seen.push('b');
  });
  expect(seen).toEqual(['a-start', 'b']);
  release();
  await Promise.all([first, second]);
  expect(seen).toEqual(['a-start', 'b', 'a-end', 'a-second']);
  await expect(
    serializeSessionOperation(host, 'a', async () => {
      throw new Error('失败');
    }),
  ).rejects.toThrow();
  expect(await serializeSessionOperation(host, 'a', async () => 42)).toBe(42);
});

it('准备完成后释放同任务操作闸，提交结果仍等待运行结束', async () => {
  const host = {} as ToposHost;
  const seen: string[] = [];
  let prepared!: () => void;
  let finish!: (value: number) => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const first = serializeSessionPreparation(host, 'a', async (ready) => {
    prepared = ready;
    entered();
    return new Promise<number>((resolve) => {
      finish = resolve;
    });
  });
  let settled = false;
  void first.then(() => {
    settled = true;
  });
  await started;
  const next = serializeSessionOperation(host, 'a', async () => {
    seen.push('next');
  });
  expect(seen).toEqual([]);
  prepared();
  try {
    await expect.poll(() => seen).toEqual(['next']);
    expect(settled).toBe(false);
  } finally {
    finish(42);
    await next;
  }
  expect(await first).toBe(42);
});

it('真实提交在上一轮运行期间接受后继输入，并在收尾后放行', async () => {
  const model = drainingDriver();
  await withPreferenceHost(
    async (host) => {
      await host.createWorkspace('w', '工作区');
      host.selectWorkspace('w');
      await provisionModel(host);
      await host.createSession('a', 'w');
      const first = host.submit('a', 'first', 'read-only');
      try {
        await expect.poll(() => host.sessions.require('a').phase).toBe('running');
        let accepted = false;
        const second = host.submit('a', 'second', 'read-only').then(() => {
          accepted = true;
        });
        await expect.poll(() => accepted).toBe(true);
        await second;
        expect(host.sessions.queueOf('a').map((input) => input.text)).toEqual(['second']);
        expect(model.started).toEqual(['first']);
        model.finish('a');
        await first;
        await expect.poll(() => model.started).toEqual(['first', 'second']);
        model.finish('a');
        await expect.poll(() => host.sessions.require('a').phase).toBe('idle');
        expect(host.sessions.queueOf('a')).toEqual([]);
      } finally {
        host.interruptSession('a');
        await first;
      }
    },
    undefined,
    { driver: model.driver },
  );
});

it('准备失败或开始运行后失败都释放后继操作并保留原异常', async () => {
  const host = {} as ToposHost;
  for (const starts of [false, true]) {
    await expect(
      serializeSessionPreparation(host, 'a', async (prepared) => {
        if (starts) {
          prepared();
        }
        throw new Error('运行失败');
      }),
    ).rejects.toThrow('运行失败');
    expect(await serializeSessionOperation(host, 'a', async () => 42)).toBe(42);
  }
});

it('审计等待前释放输入准备闸，后继输入入队且历史操作拒绝修改', async () => {
  const started: string[] = [];
  await withPreferenceHost(
    async (host) => {
      await host.createWorkspace('w', '工作区');
      host.selectWorkspace('w');
      await provisionModel(host);
      await host.createSession('a', 'w');
      let releaseAudit!: () => void;
      const auditGate = new Promise<void>((resolve) => {
        releaseAudit = resolve;
      });
      let entered!: () => void;
      const auditing = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const note = host.security.noteGovernance.bind(host.security);
      const audit = vi
        .spyOn(host.security, 'noteGovernance')
        .mockImplementation(async (...args) => {
          await note(...args);
          if (audit.mock.calls.length === 1) {
            entered();
            await auditGate;
          }
        });
      const first = host.submit('a', 'first', 'read-only');
      let second: Promise<unknown> | undefined;
      try {
        await auditing;
        let accepted = false;
        second = host.submit('a', 'second', 'read-only').then(() => {
          accepted = true;
        });
        await expect.poll(() => accepted).toBe(true);
        expect(host.sessions.queueOf('a').map((input) => input.text)).toEqual(['second']);
        expect(audit).toHaveBeenCalledTimes(1);
        expect(started).toEqual([]);
        await expect(
          serializeSessionOperation(host, 'a', async () => {
            assertHistoryIdle(host, { workspaceId: 'w', sessionId: 'a' });
          }),
        ).rejects.toMatchObject({ code: 'HISTORY_BUSY' });
      } finally {
        releaseAudit();
        await first;
        await second;
        await expect.poll(() => started).toEqual(['first', 'second']);
        audit.mockRestore();
      }
    },
    undefined,
    {
      driver: async (host, input) => {
        host.runBudget.acquire(input.budgetLease);
        started.push(input.text);
        host.runBudget.release(input.budgetLease);
        host.emitStatus(input.sessionId, 'idle');
        drainAfterRun(host, input.sessionId);
      },
    },
  );
});
