import {
  instanceMemoryForSession,
  instanceMemoryDirOf,
  MEMORY_INSTANCE_CONFIG_KEY,
} from './instance-memory.js';
import { requestMemoryRerank } from './rerank-model.js';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import type { RunContext } from '@topos/core';
import {
  backgroundServiceContribution,
  idleBackgroundLifecycle,
  runContribution,
  type PluginRunContext,
  type PluginRunContribution,
} from '@topos/plugin-node-api';

import { createFileMemoryMutationCoordinator } from './node/mutation-coordinator.js';
import { memoryEmbeddingConfigFor } from './embedding-cache-pool.js';
import {
  MEMORY_EMBEDDING_MODEL_SLOT,
  MEMORY_ORGANIZER_MODEL_SLOT,
  MEMORY_RERANK_MODEL_SLOT,
} from './model-slots.js';
import { createMemoryOrganizer, MEMORY_ORGANIZER_PROMPT_FILE } from './organizer-model.js';
import { memoryLocksDirOf, memoryProposalsDirOf } from './paths.js';
import { createMemoryProposalRepository } from './proposals.js';
import type { MemoryMutationCoordinator } from './repository.js';
import { MEMORY_MODEL_CONTEXT_KEY } from './run-contribution.js';
import {
  createMemoryRepositoryPersistenceFor,
  memoryConfigOf,
  memoryRepositoryPersistenceOf,
  MEMORY_CONFIG_KEY,
  MEMORY_PROMPT_FLAG,
  type MemoryConfig,
} from './runtime.js';
import {
  publishMemoryProposalWorkRuntime,
  withMemoryProposalRecovery,
} from './proposal-work-provider.js';
import {
  type MemoryProposalExecutionPool,
  createMemoryProposalExecutionPool,
} from './proposal-execution-pool.js';
import { createMemoryProposalWorkRuntime } from './work-executor.js';
import {
  createMemoryProposalOwnerCell,
  memoryProposalOwnerCellOf,
  withMemoryProposalOwnerCell,
} from './proposal-owner-cell.js';
import { readMemorySettings } from './settings.js';
import { MEMORY_TOOL_NAMES } from './repository-tools.js';

interface OwnerState {
  readonly lifecycleId: string;
  readonly executions: MemoryProposalExecutionPool;
}

interface OwnerPersistence {
  readonly coordinator?: MemoryMutationCoordinator | undefined;
  readonly repository: NonNullable<MemoryConfig['repository']>;
}

/** 进程 -> 用户 -> 协调器：锁目录在用户层，同一进程里的不同用户各有一份。 */
const canonicalCoordinatorByProcess = new WeakMap<object, Map<string, MemoryMutationCoordinator>>();

async function materializeMemoryRun(
  states: WeakMap<object, OwnerState>,
  { auxiliaryModels, model, workspace, sessionId }: PluginRunContext,
) {
  const process = workspace.process;
  const instance = await instanceMemoryForSession(workspace, sessionId);
  const state = states.get(process);
  const settings = await readMemorySettings(process.docs);
  const rerank = auxiliaryModels?.bind(MEMORY_RERANK_MODEL_SLOT.key, requestMemoryRerank);
  const embedding = auxiliaryModels?.embedding(MEMORY_EMBEDDING_MODEL_SLOT.key);
  const complete =
    state !== undefined && states.get(process) === state && settings.proposalFormation === true
      ? auxiliaryModels?.completePrompt(MEMORY_ORGANIZER_MODEL_SLOT.key)
      : undefined;
  const organizer =
    complete === undefined
      ? undefined
      : createMemoryOrganizer({
          complete,
          instructions: await readFile(MEMORY_ORGANIZER_PROMPT_FILE, 'utf8'),
        });
  const contextWindowTokens = model.contextWindowTokens;
  const modelContext =
    typeof contextWindowTokens === 'number' &&
    Number.isInteger(contextWindowTokens) &&
    contextWindowTokens > 0
      ? { contextWindowTokens }
      : {};
  return {
    ...(instance === undefined ? {} : { optionalExpertToolNames: MEMORY_TOOL_NAMES }),
    extensions: withMemoryProposalOwnerCell(
      {
        ...(instance === undefined ? {} : { [MEMORY_INSTANCE_CONFIG_KEY]: instance.scope }),
        [MEMORY_CONFIG_KEY]: Object.freeze({
          ...(instance === undefined
            ? {}
            : { repository: instance.repository, coordinator: instance.coordinator }),
          ...memoryEmbeddingConfigFor(workspace, embedding),
          ...(rerank === undefined
            ? {}
            : {
                reranker: {
                  rerank: (query: string, documents: readonly string[], signal?: AbortSignal) =>
                    rerank({ query, documents }, signal),
                },
              }),
          ...(instance === undefined && organizer !== undefined && states.get(process) === state
            ? { proposalOrganizer: organizer }
            : {}),
        }),
        [MEMORY_MODEL_CONTEXT_KEY]: Object.freeze(modelContext),
      },
      createMemoryProposalOwnerCell(),
    ),
    promptFlags: { [MEMORY_PROMPT_FLAG]: true },
  };
}

function persistenceFor(run: RunContext, memory: MemoryConfig): OwnerPersistence {
  const bound = memoryRepositoryPersistenceOf(run);
  if (bound !== undefined) {
    return createMemoryRepositoryPersistenceFor(run, {
      ...(memory.repository === undefined ? {} : { repository: memory.repository }),
      ...(memory.coordinator === undefined ? {} : { coordinator: memory.coordinator }),
    });
  }
  if (memory.repository !== undefined) {
    return createMemoryRepositoryPersistenceFor(run, {
      repository: memory.repository,
      ...(memory.coordinator === undefined ? {} : { coordinator: memory.coordinator }),
    });
  }
  let coordinator = memory.coordinator;
  if (coordinator === undefined) {
    const { process, userId } = run.session.workspace;
    const perUser = canonicalCoordinatorByProcess.get(process) ?? new Map();
    canonicalCoordinatorByProcess.set(process, perUser);
    coordinator =
      perUser.get(userId) ??
      createFileMemoryMutationCoordinator({
        root: process.home,
        locksDir: memoryLocksDirOf(process.layout.user(userId)),
      });
    perUser.set(userId, coordinator);
  }
  return createMemoryRepositoryPersistenceFor(run, { coordinator });
}

/** 每次插件 activation 都得到独立 generation state；不会与 Host 或另一份 staged 模块共享。 */
export function createMemoryProposalOwner(): {
  readonly background: ReturnType<typeof backgroundServiceContribution>;
  readonly run: PluginRunContribution;
} {
  const states = new WeakMap<object, OwnerState>();
  const background = backgroundServiceContribution((context) => {
    if (context.runtime === undefined) {
      return { lifecycle: idleBackgroundLifecycle, close() {} };
    }
    const process = context.runtime;
    const state = {
      lifecycleId: randomUUID(),
      executions: createMemoryProposalExecutionPool(),
    };
    states.set(process, state);
    return {
      lifecycle: state.executions.lifecycle,
      close() {
        state.executions.close(new Error('记忆候选整理后台服务已停止。'));
        if (states.get(process) === state) {
          states.delete(process);
        }
      },
    };
  });
  const run = runContribution({
    auxiliaryModelSlots: [
      MEMORY_EMBEDDING_MODEL_SLOT.key,
      MEMORY_ORGANIZER_MODEL_SLOT.key,
      MEMORY_RERANK_MODEL_SLOT.key,
    ],
    materialize: (context) => materializeMemoryRun(states, context),
    attach(context) {
      const cell = memoryProposalOwnerCellOf(context.config);
      if (cell === undefined) {
        throw new Error('记忆候选整理缺少 owner 运行单元。');
      }
      const process = context.run.session.workspace.process;
      const state = states.get(process);
      const memory = memoryConfigOf(context.config) ?? {};
      const scope = context.config.extensions?.[MEMORY_INSTANCE_CONFIG_KEY] as
        import('./instance-memory.js').MemoryInstanceScope | undefined;
      const proposalsDir =
        scope === undefined
          ? memoryProposalsDirOf(context.run.session.workspace.scope.paths)
          : `${instanceMemoryDirOf(context.run.session.workspace, scope)}/proposals`;
      const { coordinator, repository } = persistenceFor(context.run, memory);
      const runtime = createMemoryProposalWorkRuntime({
        run: context.run,
        organizer: state === undefined ? undefined : memory.proposalOrganizer,
        proposals: createMemoryProposalRepository({
          docs: process.docs,
          repository,
          dir: proposalsDir,
          ...(coordinator === undefined ? {} : { coordinator }),
        }),
        lifecycleId: state?.lifecycleId ?? randomUUID(),
        executions: state?.executions ?? createMemoryProposalExecutionPool(),
        ...(coordinator === undefined ? {} : { coordinator }),
        coordinationKey: proposalsDir,
        onProblem: (message) =>
          context.events({ type: 'notice', level: 'warn', code: 'MEMORY_ORGANIZER', message }),
      });
      const unpublish = publishMemoryProposalWorkRuntime(cell, context.run);
      const nextMemory = {
        ...memory,
        ...(coordinator === undefined ? {} : { coordinator }),
        repository,
        ...(runtime.organizerEnabled ? { proposalScheduler: runtime.scheduler } : {}),
      };
      const config = withMemoryProposalRecovery(
        {
          ...context.config,
          extensions: { ...context.config.extensions, [MEMORY_CONFIG_KEY]: nextMemory },
        },
        runtime,
      );
      return { config, close: unpublish };
    },
  });
  return { background, run };
}
