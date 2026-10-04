import type { RunContext } from '@topos/core';
import { expect, it } from 'vitest';

import {
  MEMORY_PROPOSAL_ASSIGNEE_KIND,
  createMemoryProposalExecutionPool,
  createMemoryProposalWorkRuntime,
  memoryProposalWorkExecutorProvider,
} from '@/index.js';

it('memory owner 按本轮 runtime 物化执行体，provider 释放后不泄漏到下一次物化', () => {
  const run = {} as RunContext;
  createMemoryProposalWorkRuntime({
    run,
    store: () => undefined,
    organizer: undefined,
    proposals: { create: async () => undefined },
    lifecycleId: 'fixture',
    executions: createMemoryProposalExecutionPool(),
  });

  const handle = memoryProposalWorkExecutorProvider.create({ run, config: {} });
  expect(handle.executors[MEMORY_PROPOSAL_ASSIGNEE_KIND]).toBeDefined();
  handle.dispose();
  expect(memoryProposalWorkExecutorProvider.create({ run, config: {} }).executors).toEqual({});
});
