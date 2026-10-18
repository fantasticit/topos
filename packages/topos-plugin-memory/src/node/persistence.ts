import type { RunContext } from '@topos/core';

import { memoryLocksDirOf, memoryProposalsDirOf } from '../paths.js';
import { createMemoryProposalRepository, type MemoryProposalRepository } from '../proposals.js';
import { type MemoryMutationCoordinator } from '../repository.js';
import { createMemoryRepositoryFor } from '../runtime.js';
import type { MemoryRepository } from '../types.js';
import { createFileMemoryMutationCoordinator } from './mutation-coordinator.js';

export interface NodeMemoryPersistence {
  readonly coordinator: MemoryMutationCoordinator;
  readonly proposals: MemoryProposalRepository;
  readonly repository: MemoryRepository;
}

const persistenceByRun = new WeakMap<object, NodeMemoryPersistence>();

/** 由运行上下文唯一推导标准记忆落点，避免组合根再持有一份目录规则。 */
export function createNodeMemoryPersistence(run: RunContext): NodeMemoryPersistence {
  const cached = persistenceByRun.get(run);
  if (cached !== undefined) {
    return cached;
  }
  const workspace = run.session.workspace;
  const process = workspace.process;
  const coordinator = createFileMemoryMutationCoordinator({
    root: process.home,
    locksDir: memoryLocksDirOf(process.layout.user(workspace.userId)),
  });
  const repository = createMemoryRepositoryFor(run, { coordinator });
  const proposals = createMemoryProposalRepository({
    docs: process.docs,
    repository,
    dir: memoryProposalsDirOf(workspace.scope.paths),
    coordinator,
  });
  const persistence = { coordinator, proposals, repository };
  persistenceByRun.set(run, persistence);
  return persistence;
}
