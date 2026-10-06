import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  type AgentConfig,
  type RunContext,
} from '@topos/core';
import { WORK_CONFIG_KEY, createWorkStoreFor } from '@topos/plugin-work';

import { MEMORY_PROPOSAL_ASSIGNEE_KIND } from '@/organizer.js';
import { createMemoryProposalOwner } from '@/proposal-owner.js';
import { memoryProposalOwnerCellOf } from '@/proposal-owner-cell.js';
import { memoryProposalWorkExecutorProvider } from '@/proposal-work-provider.js';
import { MEMORY_CONFIG_KEY, type MemoryConfig } from '@/runtime.js';

import { dropHome, makeHome } from './support/composition.js';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => dropHome(home)));
});

async function runFixture(runId: string) {
  const home = await makeHome('memory-proposal-owner');
  homes.push(home);
  const process = createProcessContext({ home });
  const workspace = await openWorkspaceContext(process, { userId: 'u1', workspaceId: 'w1' });
  const session = openSessionContext(workspace, { sessionId: 's1' });
  return { home, process, run: beginRun(session, { runId }) };
}

async function materializedConfig(
  owner: ReturnType<typeof createMemoryProposalOwner>,
  run: RunContext,
): Promise<Partial<AgentConfig>> {
  const materialized = await owner.run.materialize({
    workspace: run.session.workspace,
    model: {},
    policy: {},
    experts: {} as never,
    expertPackages: [],
  });
  return {
    extensions: {
      ...materialized.extensions,
      [MEMORY_CONFIG_KEY]: { proposalOrganizer: { organize: async () => [] } },
    },
  };
}

function attach(
  owner: ReturnType<typeof createMemoryProposalOwner>,
  run: RunContext,
  config: Partial<AgentConfig>,
) {
  return owner.run.attach!({
    run,
    config,
    environment: {},
    input: {} as never,
    events: vi.fn(),
  });
}

function finalConfig(run: RunContext, config: Partial<AgentConfig>): AgentConfig {
  return {
    ...config,
    extensions: {
      ...config.extensions,
      [WORK_CONFIG_KEY]: { store: createWorkStoreFor(run) },
    },
  } as AgentConfig;
}

describe('Memory proposal owner', () => {
  it.each(['provider-first', 'attachment-first'] as const)(
    '不依赖 Work 与 Memory attachment 顺序：%s',
    async (order) => {
      const fixture = await runFixture(order);
      const owner = createMemoryProposalOwner();
      const background = await owner.background.start({
        home: fixture.home,
        runtime: fixture.process,
      });
      const config = await materializedConfig(owner, fixture.run);
      const handle =
        order === 'provider-first'
          ? memoryProposalWorkExecutorProvider.create({ run: fixture.run, config })
          : undefined;
      const attached = await attach(owner, fixture.run, config);
      const actual =
        handle ?? memoryProposalWorkExecutorProvider.create({ run: fixture.run, config });
      await actual.ready?.({ tools: [] }, finalConfig(fixture.run, attached.config));

      expect(actual.executors[MEMORY_PROPOSAL_ASSIGNEE_KIND]).toBeDefined();
      await attached.close();
      expect(() => actual.executors[MEMORY_PROPOSAL_ASSIGNEE_KIND]!.start({} as never)).toThrow(
        /尚未装配/u,
      );
      await actual.dispose();
      await background.close();
    },
  );

  it('background close 取消 generation 内仍在飞的 organizer', async () => {
    const fixture = await runFixture('background-close');
    const owner = createMemoryProposalOwner();
    const background = await owner.background.start({
      home: fixture.home,
      runtime: fixture.process,
    });
    let observedSignal!: AbortSignal;
    let resolveEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      resolveEntered = resolve;
    });
    const base = await materializedConfig(owner, fixture.run);
    const config: Partial<AgentConfig> = {
      ...base,
      extensions: {
        ...base.extensions,
        [MEMORY_CONFIG_KEY]: {
          proposalOrganizer: {
            organize: async (_input: unknown, signal?: AbortSignal) => {
              observedSignal = signal!;
              resolveEntered();
              return await new Promise<never>((_resolve, reject) =>
                signal?.addEventListener('abort', () => reject(signal.reason), { once: true }),
              );
            },
          },
        },
      },
    };
    const handle = memoryProposalWorkExecutorProvider.create({ run: fixture.run, config });
    const attached = await attach(owner, fixture.run, config);
    const complete = finalConfig(fixture.run, attached.config);
    await handle.ready?.({ tools: [] }, complete);
    const scheduler = (complete.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig | undefined)
      ?.proposalScheduler;
    await scheduler?.schedule({} as never);
    const [item] = await createWorkStoreFor(fixture.run).load();
    handle.executors[MEMORY_PROPOSAL_ASSIGNEE_KIND]!.start(item!);
    await entered;
    await background.close();
    expect(observedSignal.aborted).toBe(true);
    await expect
      .poll(async () => (await createWorkStoreFor(fixture.run).load())[0]?.status)
      .toBe('failed');
    await attached.close();
  });

  it('background close 后旧 generation executor 不可新开，新 activation 可正常运行', async () => {
    const fixture = await runFixture('generation-close');
    const firstOwner = createMemoryProposalOwner();
    const firstBackground = await firstOwner.background.start({
      home: fixture.home,
      runtime: fixture.process,
    });
    const firstConfig = await materializedConfig(firstOwner, fixture.run);
    const firstAttached = await attach(firstOwner, fixture.run, firstConfig);
    const firstHandle = memoryProposalWorkExecutorProvider.create({
      run: fixture.run,
      config: firstConfig,
    });
    const firstFinal = finalConfig(fixture.run, firstAttached.config);
    await firstHandle.ready?.({ tools: [] }, firstFinal);
    const oldScheduler = (firstFinal.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig)
      .proposalScheduler!;
    await firstBackground.close();

    const oldExecutor = firstHandle.executors[MEMORY_PROPOSAL_ASSIGNEE_KIND]!;
    await expect(oldScheduler.schedule({} as never)).rejects.toThrow();
    expect(() => oldExecutor.start({ id: 'old' } as never)).toThrow();

    const next = await runFixture('generation-next');
    const secondOwner = createMemoryProposalOwner();
    const secondBackground = await secondOwner.background.start({
      home: next.home,
      runtime: next.process,
    });
    const secondConfig = await materializedConfig(secondOwner, next.run);
    const secondAttached = await attach(secondOwner, next.run, secondConfig);
    const secondHandle = memoryProposalWorkExecutorProvider.create({
      run: next.run,
      config: secondConfig,
    });
    await secondHandle.ready?.({ tools: [] }, finalConfig(next.run, secondAttached.config));
    expect(secondHandle.executors[MEMORY_PROPOSAL_ASSIGNEE_KIND]).toBeDefined();

    await firstAttached.close();
    await secondAttached.close();
    await secondBackground.close();
  });

  it('旧 attachment 迟到 close 会取消自己的执行，但不清除新 attachment runtime', async () => {
    const fixture = await runFixture('attachment-cas');
    const owner = createMemoryProposalOwner();
    const background = await owner.background.start({
      home: fixture.home,
      runtime: fixture.process,
    });
    const config = await materializedConfig(owner, fixture.run);
    const cell = memoryProposalOwnerCellOf(config)!;
    const first = await attach(owner, fixture.run, config);
    const firstOwned = cell.runtime!.owned;
    const cancelFirst = vi.spyOn(firstOwned, 'cancelAll');
    const second = await attach(owner, fixture.run, config);
    const secondOwned = cell.runtime!.owned;

    await first.close();
    expect(cancelFirst).toHaveBeenCalledOnce();
    expect(cell.runtime?.owned).toBe(secondOwned);

    await second.close();
    await background.close();
  });
});
