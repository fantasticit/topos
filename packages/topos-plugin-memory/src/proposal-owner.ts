import { randomUUID } from 'node:crypto';

import {
  backgroundServiceContribution,
  runContribution,
  type PluginRunContribution,
} from '@topos/plugin-node-api';

import { createMemoryProposalRepository } from './proposals.js';
import { createMemoryRepositoryFor, memoryConfigOf, MEMORY_CONFIG_KEY } from './runtime.js';
import { MEMORY_MODEL_CONTEXT_KEY } from './run-contribution.js';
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
import { MEMORY_PROMPT_FLAG } from './runtime.js';

interface OwnerState {
  readonly lifecycleId: string;
  readonly executions: MemoryProposalExecutionPool;
}

/** 每次插件 activation 都得到独立 generation state；不会与 Host 或另一份 staged 模块共享。 */
export function createMemoryProposalOwner(): {
  readonly background: ReturnType<typeof backgroundServiceContribution>;
  readonly run: PluginRunContribution;
} {
  const states = new WeakMap<object, OwnerState>();
  const background = backgroundServiceContribution((context) => {
    if (context.runtime === undefined) {
      return { close() {} };
    }
    const process = context.runtime;
    const state = {
      lifecycleId: randomUUID(),
      executions: createMemoryProposalExecutionPool(),
    };
    states.set(process, state);
    return {
      close() {
        state.executions.close(new Error('记忆候选整理后台服务已停止。'));
        if (states.get(process) === state) {
          states.delete(process);
        }
      },
    };
  });
  const run = runContribution({
    materialize: ({ model }) => {
      const contextWindowTokens = model.contextWindowTokens;
      const modelContext =
        typeof contextWindowTokens === 'number' &&
        Number.isInteger(contextWindowTokens) &&
        contextWindowTokens > 0
          ? { contextWindowTokens }
          : {};
      return {
        extensions: withMemoryProposalOwnerCell(
          { [MEMORY_MODEL_CONTEXT_KEY]: Object.freeze(modelContext) },
          createMemoryProposalOwnerCell(),
        ),
        promptFlags: { [MEMORY_PROMPT_FLAG]: true },
      };
    },
    attach(context) {
      const cell = memoryProposalOwnerCellOf(context.config);
      if (cell === undefined) {
        throw new Error('记忆候选整理缺少 owner 运行单元。');
      }
      const process = context.run.session.workspace.process;
      const state = states.get(process);
      const memory = memoryConfigOf(context.config) ?? {};
      const repository =
        memory.repository ??
        createMemoryRepositoryFor(
          context.run,
          memory.coordinator === undefined ? {} : { coordinator: memory.coordinator },
        );
      const coordinator = memory.coordinator;
      const runtime = createMemoryProposalWorkRuntime({
        run: context.run,
        organizer: state === undefined ? undefined : memory.proposalOrganizer,
        proposals: createMemoryProposalRepository({
          docs: process.docs,
          repository,
          dir: `${context.run.session.workspace.scope.paths.memory}/proposals`,
          ...(coordinator === undefined ? {} : { coordinator }),
        }),
        lifecycleId: state?.lifecycleId ?? randomUUID(),
        executions: state?.executions ?? createMemoryProposalExecutionPool(),
        ...(coordinator === undefined ? {} : { coordinator }),
        coordinationKey: `${context.run.session.workspace.scope.paths.memory}/proposals`,
        onProblem: (message) =>
          context.events({ type: 'notice', level: 'warn', code: 'MEMORY_ORGANIZER', message }),
      });
      const unpublish = publishMemoryProposalWorkRuntime(cell, context.run);
      const nextMemory = {
        ...memory,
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
