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
import { MEMORY_EMBEDDING_MODEL_SLOT, MEMORY_ORGANIZER_MODEL_SLOT } from '@/model-slots.js';
import { createMemoryProposalOwner } from '@/proposal-owner.js';
import { memoryProposalOwnerCellOf } from '@/proposal-owner-cell.js';
import { memoryProposalWorkExecutorProvider } from '@/proposal-work-provider.js';
import { MEMORY_CONFIG_KEY, type MemoryConfig } from '@/runtime.js';
import { MEMORY_SETTINGS_KEY, writeMemorySettings } from '@/settings.js';

import { dropHome, makeHome } from '@topos/core/testing';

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

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('Memory proposal owner', () => {
  it('物化时由 owner 解释双槽：embedding 始终可选，organizer 缺省关闭', async () => {
    const fixture = await runFixture('owner-model-slots-default');
    const owner = createMemoryProposalOwner();
    const embedding = { id: 'embedding', embed: vi.fn(async () => [[1]]) };
    const auxiliaryModels = {
      bind: () => undefined,
      embedding: vi.fn(() => embedding),
      completePrompt: vi.fn(() => vi.fn(async () => '[]')),
    };

    const materialized = await owner.run.materialize({
      workspace: fixture.run.session.workspace,
      auxiliaryModels,
      model: { contextWindowTokens: 8192 },
      policy: {},
      experts: {} as never,
      expertPackages: [],
    });
    const memory = materialized.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig | undefined;

    expect(auxiliaryModels.embedding).toHaveBeenCalledWith(MEMORY_EMBEDDING_MODEL_SLOT.key);
    expect(auxiliaryModels.completePrompt).not.toHaveBeenCalled();
    expect(memory?.embedding).toBe(embedding);
    expect(memory?.embeddingCache).toBeDefined();
    expect(memory?.proposalOrganizer).toBeUndefined();
  });

  it('只有后台服务、私有开关和 organizer 槽同时存在才启用整理', async () => {
    const fixture = await runFixture('owner-model-slots-enabled');
    const owner = createMemoryProposalOwner();
    const background = await owner.background.start({
      home: fixture.home,
      runtime: fixture.process,
    });
    await writeMemorySettings(fixture.process.docs, true);
    const complete = vi.fn(async () => '[]');
    const auxiliaryModels = {
      bind: () => undefined,
      embedding: vi.fn(() => undefined),
      completePrompt: vi.fn(() => complete),
    };

    const materialized = await owner.run.materialize({
      workspace: fixture.run.session.workspace,
      auxiliaryModels,
      model: {},
      policy: {},
      experts: {} as never,
      expertPackages: [],
    });
    const memory = materialized.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig | undefined;

    expect(auxiliaryModels.completePrompt).toHaveBeenCalledWith(MEMORY_ORGANIZER_MODEL_SLOT.key);
    await expect(
      memory?.proposalOrganizer?.organize({
        userText: 'u',
        assistantText: 'a',
        relatedMemories: [],
        source: {
          sessionId: 's',
          runId: 'r',
          fromSeq: 1,
          toSeq: 2,
          promptVersion: 'v',
        },
      }),
    ).resolves.toEqual([]);
    expect(complete).toHaveBeenCalledOnce();
    await background.close();
  });

  it('CLI 形态没有后台服务时，即使设置开启也不取 organizer 槽', async () => {
    const fixture = await runFixture('owner-without-background');
    const owner = createMemoryProposalOwner();
    await writeMemorySettings(fixture.process.docs, true);
    const completePrompt = vi.fn(() => vi.fn(async () => '[]'));

    const materialized = await owner.run.materialize({
      workspace: fixture.run.session.workspace,
      auxiliaryModels: { bind: () => undefined, embedding: () => undefined, completePrompt },
      model: {},
      policy: {},
      experts: {} as never,
      expertPackages: [],
    });
    const memory = materialized.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig | undefined;

    expect(completePrompt).not.toHaveBeenCalled();
    expect(memory?.proposalOrganizer).toBeUndefined();
  });

  it('设置读取跨 await 期间后台被撤销，旧 generation 不得重新挂回 organizer', async () => {
    const fixture = await runFixture('owner-revoked-during-materialize');
    const owner = createMemoryProposalOwner();
    const background = await owner.background.start({
      home: fixture.home,
      runtime: fixture.process,
    });
    await writeMemorySettings(fixture.process.docs, true);
    const originalRead = fixture.process.docs.read.bind(fixture.process.docs);
    const entered = deferred();
    const release = deferred();
    fixture.process.docs.read = async (key) => {
      if (key === MEMORY_SETTINGS_KEY) {
        entered.resolve();
        await release.promise;
      }
      return originalRead(key);
    };
    const completePrompt = vi.fn(() => vi.fn(async () => '[]'));
    const pending = owner.run.materialize({
      workspace: fixture.run.session.workspace,
      auxiliaryModels: { bind: () => undefined, embedding: () => undefined, completePrompt },
      model: {},
      policy: {},
      experts: {} as never,
      expertPackages: [],
    });

    await entered.promise;
    await background.close();
    release.resolve();
    const materialized = await pending;
    const memory = materialized.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig | undefined;

    expect(completePrompt).not.toHaveBeenCalled();
    expect(memory?.proposalOrganizer).toBeUndefined();
  });

  it('缺省持久层由 owner 建立，并把同一份仓储与协调器写回最终配置', async () => {
    const fixture = await runFixture('owner-persistence');
    const owner = createMemoryProposalOwner();
    const base = await materializedConfig(owner, fixture.run);
    const embedding = { id: 'owner-embedding', embed: async () => [[1]] };
    const embeddingCache = { get: () => undefined, set: vi.fn() };
    const config = {
      ...base,
      extensions: {
        ...base.extensions,
        [MEMORY_CONFIG_KEY]: {
          proposalOrganizer: { organize: async () => [] },
          embedding,
          embeddingCache,
        },
      },
    };
    const attached = await attach(owner, fixture.run, config);
    const memory = attached.config.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig | undefined;

    expect(memory?.repository).toBeDefined();
    expect(memory?.coordinator).toBeDefined();
    expect(memory?.embedding).toBe(embedding);
    expect(memory?.embeddingCache).toBe(embeddingCache);
    await expect(
      memory?.repository?.create({
        id: 'owner-persistence',
        scope: 'workspace',
        text: '由记忆 owner 持有持久层',
      }),
    ).resolves.toMatchObject({ id: 'owner-persistence', revision: 1 });

    await attached.close();
  });

  it('同一进程的并发运行复用 owner 协调器，并串行化同一长期记忆目录', async () => {
    const home = await makeHome('memory-owner-concurrency');
    homes.push(home);
    const process = createProcessContext({ home });
    const workspace = await openWorkspaceContext(process, { userId: 'u1', workspaceId: 'w1' });
    const firstRun = beginRun(openSessionContext(workspace, { sessionId: 's1' }), {
      runId: 'r1',
    });
    const secondRun = beginRun(openSessionContext(workspace, { sessionId: 's2' }), {
      runId: 'r2',
    });
    const owner = createMemoryProposalOwner();
    const first = await attach(owner, firstRun, await materializedConfig(owner, firstRun));
    const second = await attach(owner, secondRun, await materializedConfig(owner, secondRun));
    const firstMemory = first.config.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig;
    const secondMemory = second.config.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig;

    expect(secondMemory.coordinator).toBe(firstMemory.coordinator);
    const entered = deferred();
    const release = deferred();
    let active = 0;
    let maximum = 0;
    const key = workspace.scope.paths.dataDir('memory');
    const firstWrite = firstMemory.coordinator!.runExclusive(key, async () => {
      active += 1;
      maximum = Math.max(maximum, active);
      entered.resolve();
      await release.promise;
      active -= 1;
    });
    await entered.promise;
    const secondWrite = secondMemory.coordinator!.runExclusive(key, async () => {
      active += 1;
      maximum = Math.max(maximum, active);
      active -= 1;
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    release.resolve();
    await Promise.all([firstWrite, secondWrite]);

    expect(maximum).toBe(1);
    await first.close();
    await second.close();
  });

  it('同一运行跨 activation 重挂时复用原子的权威仓储与协调器 pair', async () => {
    const fixture = await runFixture('owner-reactivation-pair');
    const firstOwner = createMemoryProposalOwner();
    const secondOwner = createMemoryProposalOwner();
    const first = await attach(
      firstOwner,
      fixture.run,
      await materializedConfig(firstOwner, fixture.run),
    );
    const second = await attach(
      secondOwner,
      fixture.run,
      await materializedConfig(secondOwner, fixture.run),
    );
    const firstMemory = first.config.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig;
    const secondMemory = second.config.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig;

    expect(secondMemory.repository).toBe(firstMemory.repository);
    expect(secondMemory.coordinator).toBe(firstMemory.coordinator);
    await first.close();
    await second.close();
  });

  it('同一运行先显式绑定 coordinator 后，空配置重挂复用已绑定的权威 pair', async () => {
    const fixture = await runFixture('owner-explicit-coordinator-reattach');
    const firstOwner = createMemoryProposalOwner();
    const firstBase = await materializedConfig(firstOwner, fixture.run);
    const coordinator = {
      async runExclusive<T>(_key: string, task: () => Promise<T>): Promise<T> {
        return task();
      },
    };
    const first = await attach(firstOwner, fixture.run, {
      ...firstBase,
      extensions: {
        ...firstBase.extensions,
        [MEMORY_CONFIG_KEY]: { coordinator },
      },
    });
    const secondOwner = createMemoryProposalOwner();
    const second = await attach(
      secondOwner,
      fixture.run,
      await materializedConfig(secondOwner, fixture.run),
    );
    const firstMemory = first.config.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig;
    const secondMemory = second.config.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig;

    expect(secondMemory.repository).toBe(firstMemory.repository);
    expect(secondMemory.coordinator).toBe(coordinator);
    await first.close();
    await second.close();
  });

  it('显式持久层覆盖保持调用方提供的对象身份', async () => {
    const fixture = await runFixture('owner-persistence-override');
    const owner = createMemoryProposalOwner();
    const base = await materializedConfig(owner, fixture.run);
    const coordinator = {
      async runExclusive<T>(_key: string, task: () => Promise<T>): Promise<T> {
        return task();
      },
    };
    const repository = { owner: 'explicit' } as unknown as NonNullable<MemoryConfig['repository']>;
    const config = {
      ...base,
      extensions: {
        ...base.extensions,
        [MEMORY_CONFIG_KEY]: {
          proposalOrganizer: { organize: async () => [] },
          coordinator,
          repository,
        },
      },
    };
    const attached = await attach(owner, fixture.run, config);
    const memory = attached.config.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig;

    expect(memory.coordinator).toBe(coordinator);
    expect(memory.repository).toBe(repository);

    const reattachedOwner = createMemoryProposalOwner();
    const reattached = await attach(
      reattachedOwner,
      fixture.run,
      await materializedConfig(reattachedOwner, fixture.run),
    );
    const reattachedMemory = reattached.config.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig;
    expect(reattachedMemory.coordinator).toBe(coordinator);
    expect(reattachedMemory.repository).toBe(repository);

    await reattached.close();
    await attached.close();
  });

  it('只显式提供 repository 时不伪造与它无关的 canonical coordinator', async () => {
    const fixture = await runFixture('owner-repository-only-override');
    const owner = createMemoryProposalOwner();
    const base = await materializedConfig(owner, fixture.run);
    const repository = { owner: 'repository-only' } as unknown as NonNullable<
      MemoryConfig['repository']
    >;
    const config = {
      ...base,
      extensions: {
        ...base.extensions,
        [MEMORY_CONFIG_KEY]: {
          proposalOrganizer: { organize: async () => [] },
          repository,
        },
      },
    };
    const attached = await attach(owner, fixture.run, config);
    const memory = attached.config.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig;

    expect(memory.repository).toBe(repository);
    expect(memory.coordinator).toBeUndefined();

    const reattachedOwner = createMemoryProposalOwner();
    const reattached = await attach(
      reattachedOwner,
      fixture.run,
      await materializedConfig(reattachedOwner, fixture.run),
    );
    const reattachedMemory = reattached.config.extensions?.[MEMORY_CONFIG_KEY] as MemoryConfig;
    expect(reattachedMemory.repository).toBe(repository);
    expect(reattachedMemory.coordinator).toBeUndefined();

    await reattached.close();
    await attached.close();
  });

  it('同一运行已绑定持久化对后拒绝换入另一份显式 repository', async () => {
    const fixture = await runFixture('owner-repository-conflict');
    const firstOwner = createMemoryProposalOwner();
    const first = await attach(
      firstOwner,
      fixture.run,
      await materializedConfig(firstOwner, fixture.run),
    );
    const secondOwner = createMemoryProposalOwner();
    const base = await materializedConfig(secondOwner, fixture.run);
    const repository = { owner: 'replacement' } as unknown as NonNullable<
      MemoryConfig['repository']
    >;

    expect(() =>
      attach(secondOwner, fixture.run, {
        ...base,
        extensions: {
          ...base.extensions,
          [MEMORY_CONFIG_KEY]: { repository },
        },
      }),
    ).toThrow(/已经绑定另一份仓储/u);
    await first.close();
  });

  it('同一运行已建立默认 pair 后拒绝换入不匹配的显式 coordinator', async () => {
    const fixture = await runFixture('owner-coordinator-conflict');
    const firstOwner = createMemoryProposalOwner();
    const first = await attach(
      firstOwner,
      fixture.run,
      await materializedConfig(firstOwner, fixture.run),
    );
    const secondOwner = createMemoryProposalOwner();
    const base = await materializedConfig(secondOwner, fixture.run);
    const config = {
      ...base,
      extensions: {
        ...base.extensions,
        [MEMORY_CONFIG_KEY]: {
          proposalOrganizer: { organize: async () => [] },
          coordinator: { runExclusive: async <T>(_key: string, task: () => Promise<T>) => task() },
        },
      },
    };

    expect(() => attach(secondOwner, fixture.run, config)).toThrow(/已经绑定另一份写协调器/u);
    await first.close();
  });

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
