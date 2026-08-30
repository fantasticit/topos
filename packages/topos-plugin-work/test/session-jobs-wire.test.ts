import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  activateKernelPluginDefinition,
  applyKernelPluginRuntimeContexts,
  beginRun,
  createKernelPluginRegistry,
  createKernelPluginScopeManager,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@topos/core';
import { describe, expect, it } from 'vitest';
import { WORK_BUILTIN_PLUGIN } from '@/builtin-plugin';
import { WORK_JOBS_SERVICE, type SessionJobPool } from '@/session-jobs';
import { workStoreFor } from '@/runtime';

describe('后台作业会话作用域接线', () => {
  it('主运行结束后作业继续，后续运行共享名册，会话释放等待取消和结局写回', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-work-job-scope-'));
    let aborted = false;
    let cancelled!: () => void;
    const cancellation = new Promise<void>((resolve) => {
      cancelled = resolve;
    });
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const process = createProcessContext({
      home,
      runner: {
        async run(request) {
          await new Promise<void>((resolve) =>
            request.signal?.addEventListener(
              'abort',
              () => {
                aborted = true;
                cancelled();
                resolve();
              },
              { once: true },
            ),
          );
          await barrier;
          return {
            exitCode: null,
            stdout: '',
            stderr: '',
            timedOut: false,
            outputTruncated: false,
          };
        },
      },
    });
    const workspace = await openWorkspaceContext(process, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: true,
    });
    const session = openSessionContext(workspace, { sessionId: 'session' });
    const run = beginRun(session, { runId: 'first' });
    const next = beginRun(session, { runId: 'second' });
    const registry = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registry, WORK_BUILTIN_PLUGIN, { provenance: 'builtin' });
    const scopes = createKernelPluginScopeManager(registry);
    try {
      const scope = await scopes.open(run);
      const config = await applyKernelPluginRuntimeContexts(
        registry.runtimeContexts,
        run,
        {
          modelName: 'test',
          deploymentMode: 'workspace-write',
          requiredEnforcement: 'full',
          shell: ['fake-shell', '-c'],
          env: {},
        },
        {
          scope,
          onDispose: scope.onDispose,
          lifecycleId: 'runtime',
          daemonHealth: () => ({
            state: 'running',
            reason: 'healthy',
            supervision: 'platform',
            lastScheduledEpochMs: 1,
            pid: 1,
          }),
        },
      );
      const store = workStoreFor(run, config);
      if (store === undefined) {
        throw new Error('工作项存储未安装。');
      }
      expect(
        await store.apply([
          {
            kind: 'create',
            item: {
              id: 'job',
              title: '后台作业',
              status: 'pending',
              scope: 'session',
              assignee: { kind: 'job', command: 'wait' },
              origin: { kind: 'model' },
            },
          },
        ]),
      ).toMatchObject({ ok: true });
      expect(
        await store.apply([{ kind: 'update', id: 'job', status: 'in_progress' }]),
      ).toMatchObject({ ok: true });
      const jobs = await scope.resolve<SessionJobPool>(WORK_JOBS_SERVICE);
      await scopes.release(run);
      run.dispose();
      expect(jobs.inFlight()).toEqual(['job']);
      expect(aborted).toBe(false);
      expect(await (await scopes.open(next)).resolve(WORK_JOBS_SERVICE)).toBe(jobs);
      await scopes.release(next);
      next.dispose();
      let disposed = false;
      const closing = scopes.release(session).then(() => {
        disposed = true;
      });
      await Promise.race([
        cancellation,
        closing.then(() => {
          throw new Error('会话没有等待后台作业取消。');
        }),
      ]);
      expect([aborted, disposed]).toEqual([true, false]);
      release();
      await closing;
      expect(jobs.inFlight()).toEqual([]);
      expect((await store.load()).find((item) => item.id === 'job')?.status).toBe('cancelled');
    } finally {
      release();
      await scopes.dispose();
      registry.dispose();
      run.dispose();
      next.dispose();
      session.dispose();
      workspace.dispose();
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
