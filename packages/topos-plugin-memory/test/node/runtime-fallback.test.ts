import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  type AgentConfig,
} from '@topos/core';
import { expect, it } from 'vitest';
import { memoryRuntimeContribution } from '@/node/runtime-contribution';
import { memoryModelPorts } from '@/node/runtime-models';
import { MEMORY_CONFIG_KEY, type MemoryConfig } from '@/runtime';

it('未安装工作项或未提供模型绑定时记忆仍闭环可用，不隐式创建后台调度', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-memory-fallback-'));
  const process = createProcessContext({ home });
  const workspace = await openWorkspaceContext(process, {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: true,
  });
  const session = openSessionContext(workspace, { sessionId: 'one' });
  const run = beginRun(session, { runId: 'run' });
  const config: AgentConfig = {
    modelName: 'main',
    deploymentMode: 'read-only',
    requiredEnforcement: 'partial',
  };
  const services = {
    daemonHealth: () =>
      ({
        state: 'running',
        reason: 'healthy',
        supervision: 'platform',
        pid: 1,
        lastScheduledEpochMs: 1,
      }) as const,
  };
  try {
    const patch = await memoryRuntimeContribution({ run, config, services });
    const memory = patch.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig;
    expect(patch.promptFlags).toEqual({ memory: true });
    expect(patch.toolExtensions).toHaveLength(1);
    expect(memory.proposalScheduler).toBeUndefined();
    expect(memory.repository).toBeDefined();
    await memory.repository?.create({
      scope: 'workspace',
      text: 'Persisted fact',
      recall: 'relevant',
      tags: [],
      source: 'user',
    });
    expect(await memory.repository?.list('workspace')).toHaveLength(1);
    expect(await memoryModelPorts(services, config)).toEqual({
      embedding: undefined,
      organizer: undefined,
      contextWindowTokens: undefined,
    });
    expect(
      await memoryModelPorts(
        {
          ...services,
          modelProfiles: () => ({
            currentId: 'current',
            profiles: [
              {
                id: 'current',
                displayName: 'Current',
                baseUrl: 'http://127.0.0.1:8000',
                model: 'main',
                contextWindow: 1024,
                fillUsage: [],
              },
            ],
            bindings: {},
            secrets: {},
          }),
        },
        config,
      ),
    ).toMatchObject({ embedding: undefined, organizer: undefined, contextWindowTokens: 1024 });
  } finally {
    run.dispose();
    session.dispose();
    workspace.dispose();
    process.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
