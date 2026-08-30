import type { PluginRuntimeContext, PluginRuntimePatch } from '@topos/core';
import {
  WORK_CONFIG_KEY,
  WORK_EXECUTORS_SERVICE,
  WORK_STORE_SERVICE,
  workStoreFor,
  type WorkConfig,
  type WorkExecutionHandle,
  type WorkspaceWorkStores,
} from '@topos/plugin-work';
import {
  createMemoryRepositoryFor,
  MEMORY_CONFIG_KEY,
  MEMORY_PROMPT_FLAG,
  type MemoryConfig,
} from '../runtime.js';
import { memoryToolExtension } from '../register.js';
import { createMemoryProposalRepository } from '../proposals.js';
import { memoryEmbeddingConfigFor } from '../embedding-cache-pool.js';
import { createFileMemoryMutationCoordinator } from './mutation-coordinator.js';
import { memoryModelPorts } from './runtime-models.js';
import { createMemoryProposalWorkRuntime, type MemoryProposalExecutionPool } from './work.js';

export const MEMORY_EXECUTIONS_SERVICE = '@topos/plugin-memory.executions';

export async function memoryRuntimeContribution(
  context: PluginRuntimeContext,
): Promise<PluginRuntimePatch> {
  const { run, config, services } = context;
  const workspace = run.session.workspace;
  const coordinator = createFileMemoryMutationCoordinator({ root: workspace.process.home });
  const repository = createMemoryRepositoryFor(run, { coordinator });
  const models = await memoryModelPorts(services, config, run.signal);
  const memory: MemoryConfig = {
    coordinator,
    repository,
    ...memoryEmbeddingConfigFor(workspace, models.embedding),
    contextWindowTokens: models.contextWindowTokens,
  };
  const existing = config.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig | undefined;
  const work = config.extensions?.[WORK_CONFIG_KEY] as WorkConfig | undefined;
  if (services.scope !== undefined && services.capabilityEnabled?.('work') === true) {
    const stores = await services.scope.resolve<WorkspaceWorkStores>(WORK_STORE_SERVICE);
    const handle = await services.scope.resolve<WorkExecutionHandle>(WORK_EXECUTORS_SERVICE);
    const store = workStoreFor(run, {
      ...config,
      extensions: {
        ...config.extensions,
        [WORK_CONFIG_KEY]: work ?? {
          store: stores.forRun(run),
          executors: handle.registry,
          lifecycleId: services.lifecycleId,
        },
      },
    });
    const proposalDir = `${workspace.scope.paths.memory}/proposals`;
    const proposals = createMemoryProposalRepository({
      docs: workspace.process.docs,
      repository,
      dir: proposalDir,
      coordinator,
    });
    const runtime = createMemoryProposalWorkRuntime({
      store: () => store,
      registry: work?.executors ?? handle.registry,
      organizer: models.organizer,
      proposals,
      lifecycleId: services.lifecycleId ?? run.runId,
      executions:
        await services.scope.resolve<MemoryProposalExecutionPool>(MEMORY_EXECUTIONS_SERVICE),
      coordinator,
      coordinationKey: proposalDir,
      onProblem: (message) =>
        config.events?.({ type: 'notice', level: 'warn', code: 'MEMORY_ORGANIZER', message }),
    });
    // 在返回配置、开始 agent prepare 之前恢复，先于工作项的通用孤儿回收。
    await runtime.recover();
    const configured = {
      ...memory,
      ...(runtime.organizerEnabled ? { proposalScheduler: runtime.scheduler } : {}),
      ...existing,
    };
    return {
      extensions: { [MEMORY_CONFIG_KEY]: configured },
      toolExtensions: [memoryToolExtension(configured)],
      promptFlags: { [MEMORY_PROMPT_FLAG]: true },
    };
  }
  const configured = { ...memory, ...existing };
  return {
    extensions: { [MEMORY_CONFIG_KEY]: configured },
    toolExtensions: [memoryToolExtension(configured)],
    promptFlags: { [MEMORY_PROMPT_FLAG]: true },
  };
}
