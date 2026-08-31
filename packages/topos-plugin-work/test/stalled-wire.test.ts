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
  type AgentEvent,
} from '@topos/core';
import { describe, expect, it } from 'vitest';
import { WORK_BUILTIN_PLUGIN } from '@/builtin-plugin';
import { WORK_EXECUTORS_SERVICE } from '@/scoped-services';
import type { WorkExecutionHandle } from '@/runtime-executors';
import { workStoreFor } from '@/runtime';

describe('派发停摆的真实运行接线', () => {
  it.each(['unregistered', 'start-failed', 'running'] as const)(
    '%s 的回滚与诊断经正式运行贡献执行',
    async (scenario) => {
      const home = await mkdtemp(path.join(os.tmpdir(), 'topos-work-stalled-'));
      const process = createProcessContext({ home });
      const workspace = await openWorkspaceContext(process, {
        userId: 'local',
        workspaceId: 'default',
        createIfMissing: true,
      });
      const session = openSessionContext(workspace, { sessionId: 'session' });
      const run = beginRun(session, { runId: 'run' });
      const registry = createKernelPluginRegistry();
      await activateKernelPluginDefinition(registry, WORK_BUILTIN_PLUGIN, {
        provenance: 'builtin',
      });
      const scopes = createKernelPluginScopeManager(registry);
      try {
        const events: AgentEvent[] = [];
        const scope = await scopes.open(run);
        const config = await applyKernelPluginRuntimeContexts(
          registry.runtimeContexts,
          run,
          {
            modelName: 'test',
            deploymentMode: 'workspace-write',
            requiredEnforcement: 'full',
            events: (event) => events.push(event),
          },
          {
            scope,
            onDispose: scope.onDispose,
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
        const handle = await scope.resolve<WorkExecutionHandle>(WORK_EXECUTORS_SERVICE);
        if (scenario === 'start-failed') {
          handle.registry.register('fixture.worker', {
            start() {
              throw new Error('ENOENT');
            },
          });
        }
        if (scenario === 'running') {
          handle.addInFlight(() => ['task']);
        }
        expect(
          await store.apply([
            {
              kind: 'create',
              item: {
                id: 'task',
                title: '任务',
                status: 'pending',
                scope: 'session',
                assignee: { kind: 'extension', extKind: 'fixture.worker', params: {} },
                origin: { kind: 'model' },
              },
            },
          ]),
        ).toMatchObject({ ok: true });
        expect(
          await store.apply([{ kind: 'update', id: 'task', status: 'in_progress' }]),
        ).toMatchObject({ ok: true });
        await handle.flush();
        expect((await store.load())[0]?.status).toBe(
          scenario === 'running' ? 'in_progress' : 'failed',
        );
        expect(
          events.filter((event) => event.type === 'notice' && event.code === 'WORK_DISPATCH'),
        ).toHaveLength(1);
        if (scenario === 'start-failed') {
          expect((await store.load())[0]?.terminalReason).toContain('ENOENT');
        }
      } finally {
        await scopes.dispose();
        registry.dispose();
        run.dispose();
        session.dispose();
        workspace.dispose();
        process.dispose();
        await rm(home, { recursive: true, force: true });
      }
    },
  );
});
