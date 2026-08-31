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
import { WORK_BUILTIN_PLUGIN, workStoreFor } from '@topos/plugin-work';
import { describe, expect, it } from 'vitest';
import { MEMORY_BUILTIN_PLUGIN } from '@/node/builtin-plugin';
import { MEMORY_CONFIG_KEY, type MemoryConfig } from '@/runtime';
import { MEMORY_ORGANIZER_MODEL_SLOT } from '@/model-slots';

describe('记忆后台整理真实装配', () => {
  it('插件自主配置整理器并通过工作项执行体完成候选调度，运行结束不取消整理', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-memory-runtime-'));
    const process = createProcessContext({ home });
    const workspace = await openWorkspaceContext(process, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: true,
    });
    const session = openSessionContext(workspace, { sessionId: 'session' });
    const run = beginRun(session, { runId: 'run' });
    const registry = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registry, WORK_BUILTIN_PLUGIN, { provenance: 'builtin' });
    await activateKernelPluginDefinition(registry, MEMORY_BUILTIN_PLUGIN, {
      provenance: 'builtin',
    });
    const scopes = createKernelPluginScopeManager(registry);
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    let finished!: () => void;
    const settled = new Promise<void>((resolve) => {
      finished = resolve;
    });
    let signal: AbortSignal | undefined;
    try {
      const scope = await scopes.open(run);
      const config = await applyKernelPluginRuntimeContexts(
        registry.runtimeContexts,
        run,
        {
          modelName: 'test',
          deploymentMode: 'workspace-write',
          requiredEnforcement: 'full',
          events: (event) => {
            if (event.type === 'work.delta' && JSON.stringify(event).includes('"done"')) {
              finished();
            }
          },
        },
        {
          scope,
          onDispose: scope.onDispose,
          capabilityEnabled: () => true,
          lifecycleId: 'instance',
          modelProfiles: () => ({
            currentId: 'aux',
            profiles: [
              {
                id: 'aux',
                displayName: '整理',
                model: 'aux',
                baseUrl: 'http://127.0.0.1:8000',
                fillUsage: [],
              },
            ],
            secrets: { aux: 'key' },
            bindings: { [MEMORY_ORGANIZER_MODEL_SLOT.key]: 'aux' },
          }),
          auxiliaryModelTransport: () => ({
            id: 'fake',
            invoke: async function* () {},
            completePrompt: async (_request, context) => {
              signal = context.signal;
              entered();
              await barrier;
              return '[]';
            },
          }),
          configuration: () => ({ memoryProposals: true }),
          daemonHealth: () => ({
            state: 'running',
            reason: 'healthy',
            supervision: 'platform',
            lastScheduledEpochMs: 1,
            pid: 1,
          }),
        },
      );
      const memory = config.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig;
      expect(memory.proposalScheduler).toBeDefined();
      await memory.proposalScheduler?.schedule({
        userText: '输入',
        assistantText: '回复',
        relatedMemories: [],
        source: {
          sessionId: 'session',
          runId: 'run',
          fromSeq: 1,
          toSeq: 2,
          promptVersion: 'memory-organizer/1',
        },
      });
      await started;
      await scopes.release(run);
      run.dispose();
      expect(signal?.aborted).toBe(false);
      release();
      await settled;
      expect((await workStoreFor(run, config)?.load())?.map((item) => item.status)).toEqual([
        'done',
      ]);
    } finally {
      release();
      await scopes.dispose();
      registry.dispose();
      run.dispose();
      session.dispose();
      workspace.dispose();
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
