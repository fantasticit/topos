import type { AgentConfig, RunContext } from '@topos/core';

import type { OwnedMemoryProposalRuntime } from './work-executor.js';

const MEMORY_PROPOSAL_OWNER_CELL_KEY = 'topos.memory.proposal-owner';

export interface MemoryProposalOwnerCell {
  handleEpoch: number;
  attachmentEpoch: number;
  runtime?: { readonly run: RunContext; readonly owned: OwnedMemoryProposalRuntime } | undefined;
}

export function createMemoryProposalOwnerCell(): MemoryProposalOwnerCell {
  return { handleEpoch: 0, attachmentEpoch: 0 };
}

export function memoryProposalOwnerCellOf(
  config: Readonly<Partial<AgentConfig>>,
): MemoryProposalOwnerCell | undefined {
  const value = config.extensions?.[MEMORY_PROPOSAL_OWNER_CELL_KEY];
  return typeof value === 'object' && value !== null
    ? (value as MemoryProposalOwnerCell)
    : undefined;
}

export function withMemoryProposalOwnerCell(
  extensions: Readonly<Record<string, unknown>>,
  cell: MemoryProposalOwnerCell,
): Readonly<Record<string, unknown>> {
  return Object.freeze({ ...extensions, [MEMORY_PROPOSAL_OWNER_CELL_KEY]: cell });
}
