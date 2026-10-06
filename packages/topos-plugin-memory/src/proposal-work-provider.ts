import type { AgentConfig, AgentExtension, RunContext } from '@topos/core';
import {
  type WorkExecutor,
  type WorkExecutorProvider,
  type WorkExecutorProviderContext,
} from '@topos/plugin-work';

import { MEMORY_PROPOSAL_ASSIGNEE_KIND } from './organizer.js';
import { memoryProposalOwnerCellOf, type MemoryProposalOwnerCell } from './proposal-owner-cell.js';
import {
  forgetOwnedMemoryProposalRuntime,
  ownedMemoryProposalRuntimeFor,
  type MemoryProposalWorkRuntime,
  type OwnedMemoryProposalRuntime,
} from './work-executor.js';

function runtimeForCell(
  cell: MemoryProposalOwnerCell,
  run: RunContext,
): OwnedMemoryProposalRuntime {
  const published = cell.runtime;
  if (published === undefined || published.run !== run) {
    throw new Error('记忆候选整理运行时尚未装配。');
  }
  return published.owned;
}

/** Work 的执行体由 Memory owner cell 延迟解析，不依赖两插件 attachment 的先后顺序。 */
export const memoryProposalWorkExecutorProvider: WorkExecutorProvider = Object.freeze({
  create({ run, config }: WorkExecutorProviderContext) {
    const cell = memoryProposalOwnerCellOf(config);
    if (cell === undefined) {
      return { executors: {}, dispose() {} };
    }
    cell.handleEpoch += 1;
    const epoch = cell.handleEpoch;
    let binding: number | undefined;
    const current = (): boolean => cell.handleEpoch === epoch;
    const assertCurrent = (): void => {
      if (!current()) {
        throw new Error('记忆候选整理执行体句柄已经失效。');
      }
    };
    const executor: WorkExecutor = {
      start: (item) => {
        assertCurrent();
        return runtimeForCell(cell, run).executor.start(item);
      },
      isRunning: (item) =>
        current() &&
        cell.runtime?.run === run &&
        cell.runtime.owned.executor.isRunning?.(item) === true,
      cancel: (item, reason) => {
        if (current() && cell.runtime?.run === run) {
          cell.runtime.owned.executor.cancel?.(item, reason);
        }
      },
    };
    return {
      executors: { [MEMORY_PROPOSAL_ASSIGNEE_KIND]: executor },
      ready(
        _agent: { readonly tools: readonly import('@topos/core').Tool[] },
        finalConfig: AgentConfig,
      ) {
        if (cell.handleEpoch !== epoch) {
          throw new Error('记忆候选整理的工作项存储绑定已经失效。');
        }
        const runtime = runtimeForCell(cell, run);
        binding = runtime.claimBinding();
        runtime.bindStore(binding, finalConfig);
      },
      dispose() {
        if (cell.handleEpoch !== epoch) {
          return;
        }
        const runtime = cell.runtime?.run === run ? cell.runtime.owned : undefined;
        if (runtime !== undefined && binding !== undefined) {
          runtime.releaseStore(binding);
        }
      },
    };
  },
});

/** 把本轮 owner runtime 发布给 lazy provider；attachment token 防止旧 close 清掉新值。 */
export function publishMemoryProposalWorkRuntime(
  cell: MemoryProposalOwnerCell,
  run: RunContext,
): () => void {
  const owned = ownedMemoryProposalRuntimeFor(run);
  if (owned === undefined) {
    throw new Error('记忆候选整理运行时尚未创建。');
  }
  cell.attachmentEpoch += 1;
  const epoch = cell.attachmentEpoch;
  cell.runtime = { run, owned };
  return () => {
    owned.cancelAll(new Error('记忆候选整理所属运行已关闭。'));
    forgetOwnedMemoryProposalRuntime(run, owned);
    if (cell.attachmentEpoch === epoch && cell.runtime?.owned === owned) {
      cell.runtime = undefined;
    }
  };
}

function recoveryExtension(runtime: MemoryProposalWorkRuntime): AgentExtension {
  return () => ({ prepare: () => runtime.recover() });
}

/** 候选恢复必须排在通用孤儿回收之前，先改持有者再让回收器判定。 */
export function withMemoryProposalRecovery(
  config: Partial<AgentConfig>,
  runtime: MemoryProposalWorkRuntime | undefined,
): Partial<AgentConfig> {
  if (runtime?.organizerEnabled !== true) {
    return config;
  }
  return {
    ...config,
    agentExtensions: [recoveryExtension(runtime), ...(config.agentExtensions ?? [])],
  };
}
