import type { RunContext } from '@topos/core';
import { describe, expect, it, vi } from 'vitest';

import { MEMORY_PROPOSAL_ASSIGNEE_KIND } from '@/organizer.js';
import {
  createMemoryProposalOwnerCell,
  withMemoryProposalOwnerCell,
} from '@/proposal-owner-cell.js';
import { memoryProposalWorkExecutorProvider } from '@/proposal-work-provider.js';
import type { OwnedMemoryProposalRuntime } from '@/work-executor.js';

describe('Memory proposal lazy provider', () => {
  it('新 handle 建立后旧 executor 全面 fail-closed，且旧 cancel 不影响新 handle', () => {
    const run = {} as RunContext;
    const start = vi.fn();
    const isRunning = vi.fn(() => true);
    const cancel = vi.fn();
    const owned = {
      executor: { start, isRunning, cancel },
      cancelAll: vi.fn(),
      claimBinding: vi.fn(() => 1),
      bindStore: vi.fn(),
      releaseStore: vi.fn(() => true),
    } satisfies OwnedMemoryProposalRuntime;
    const cell = createMemoryProposalOwnerCell();
    cell.runtime = { run, owned };
    const config = { extensions: withMemoryProposalOwnerCell({}, cell) };
    const first = memoryProposalWorkExecutorProvider.create({ run, config });
    const second = memoryProposalWorkExecutorProvider.create({ run, config });
    const item = { id: 'work-1' } as never;

    expect(() => first.executors[MEMORY_PROPOSAL_ASSIGNEE_KIND]!.start(item)).toThrow(/失效/u);
    expect(first.executors[MEMORY_PROPOSAL_ASSIGNEE_KIND]!.isRunning?.(item)).toBe(false);
    first.executors[MEMORY_PROPOSAL_ASSIGNEE_KIND]!.cancel?.(item, 'stale');
    expect(cancel).not.toHaveBeenCalled();

    second.executors[MEMORY_PROPOSAL_ASSIGNEE_KIND]!.start(item);
    expect(start).toHaveBeenCalledOnce();
  });
});
