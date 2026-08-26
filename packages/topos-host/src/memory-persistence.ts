import type { ProcessContext, RunContext } from '@topos/core';
import {
  createMemoryProposalRepository,
  createMemoryRepositoryFor,
  type MemoryMutationCoordinator,
  type MemoryProposalRepository,
  type MemoryRepository,
} from '@topos/plugin-memory';
import { createFileMemoryMutationCoordinator } from '@topos/plugin-memory/node';

export function memoryFor(
  run: RunContext,
  process: ProcessContext,
  proposalDir: string,
): {
  readonly coordinator: MemoryMutationCoordinator;
  readonly proposals: MemoryProposalRepository;
  readonly repository: MemoryRepository;
} {
  const coordinator = createFileMemoryMutationCoordinator({ root: process.home });
  const repository = createMemoryRepositoryFor(run, { coordinator });
  const proposals = createMemoryProposalRepository({
    docs: process.docs,
    repository,
    dir: proposalDir,
    coordinator,
  });
  return { coordinator, proposals, repository };
}
