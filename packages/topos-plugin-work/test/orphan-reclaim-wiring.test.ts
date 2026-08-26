/**
 * 起跑之前先收掉上一个实例留下的孤儿（P5 `topos-work-tree` §5.7 的接线那一半），
 * 以及它的**另一半前提**：跑起来的项到底有没有被盖上章。
 *
 * 判定与留痕本身在 `test/reclaim.test.ts` 里钉过了。这里只钉**接线**，因为这条路有两个
 * 各自无声的失效方式：
 *
 *  1. `reclaimOrphanWork` 写得再对，组合根不调它就等于没有；
 *  2. **调了也白调**——没有人往工作项上写持有者的话，判定恒为空表。第 2 条不是假想：
 *     它是这份用例补上之前的产线实况（全仓只有子代理账本盖过章，作业与成员都没有）。
 *
 * 两条的现象一模一样：「模型建了个项，被告知这一层有人占着位，而那个人早就不在了」
 * （`layer-busy` 认的是 `in_progress`，孤儿正好卡在那个状态）。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createAgent } from '@core/composition/agent';
import { ORPHAN_RECLAIM_MARKER, WORK_CONFIG_KEY, workAgentExtension, workStoreFor } from '@/index';
import type { WorkItem, WorkStore } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep, userInput } from './support/loop';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 上一个实例留下的一条：还写着进行中，持有者却是个已经不在的实例。 */
const ORPHAN: WorkItem = {
  id: 'j-old',
  title: '上一个实例起的构建',
  status: 'in_progress',
  scope: 'session',
  assignee: { kind: 'job', command: 'sleep 1' },
  origin: { kind: 'model' },
  lifecycleId: 'life-dead',
};

const BASE = {
  modelName: 'm',
  deploymentMode: 'workspace-write',
  requiredEnforcement: 'full',
  /**
   * **派生运行扩展要装上**：起跑前收孤儿这条线现在由它交出来。
   * 组合根忘了这一行的后果与从前"忘了调 `reclaimOrphanJobs`"一字不差——
   * 没有任何现象，只有那批孤儿一直占着同层唯一的进行中名额。
   */
  agentExtensions: [workAgentExtension()],
} as const;

/** 本次运行那一份存储。**必须与 `createAgent` 用的是同一个实例**（按运行记忆）。 */
function storeOf(fixture: AgentFixture, work: Record<string, unknown>): WorkStore {
  const store = workStoreFor(fixture.run, { extensions: { [WORK_CONFIG_KEY]: work } });
  if (store === undefined) {
    throw new Error('这条用例要一份工作项存储');
  }
  return store;
}

async function seedOrphan(store: WorkStore): Promise<void> {
  const seeded = await store.apply([{ kind: 'create', item: ORPHAN }]);
  expect(seeded.ok).toBe(true);
}

async function statusOf(store: WorkStore, id: string): Promise<WorkItem | undefined> {
  return (await store.load()).find((item) => item.id === id);
}

describe('起跑之前收掉孤儿作业', () => {
  it('给了实例标识：孤儿在第一步之前就被收成 failed，且留痕说得出是一次回收', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const store = storeOf(fixture, { lifecycleId: 'life-now' });
    await seedOrphan(store);

    const agent = createAgent(fixture.run, {
      ...BASE,
      extensions: { [WORK_CONFIG_KEY]: { lifecycleId: 'life-now' } },
    });
    await agent.start({ input: userInput('随便说点什么') });

    const item = await statusOf(store, 'j-old');
    expect(item?.status).toBe('failed');
    // 判据是常量而不是文案：`terminalReason` 是自由文本，钉句子等于钉文案。
    expect(item?.terminalReason).toContain(ORPHAN_RECLAIM_MARKER);
    // 原持有者要说得出来——否则事后没人答得上"这是谁留下的"。
    expect(item?.terminalReason).toContain('life-dead');
  });

  it('不给实例标识就一条都不动：判不出来就别判，猜错了会杀掉正在干的活', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const store = storeOf(fixture, {});
    await seedOrphan(store);

    const agent = createAgent(fixture.run, { ...BASE, extensions: { [WORK_CONFIG_KEY]: {} } });
    await agent.start({ input: userInput('随便说点什么') });

    expect((await statusOf(store, 'j-old'))?.status).toBe('in_progress');
  });

  it('持有者就是本实例的项不算孤儿——那是自己正在跑的活', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const store = storeOf(fixture, { lifecycleId: 'life-now' });
    await store.apply([{ kind: 'create', item: { ...ORPHAN, lifecycleId: 'life-now' } }]);

    const agent = createAgent(fixture.run, {
      ...BASE,
      extensions: { [WORK_CONFIG_KEY]: { lifecycleId: 'life-now' } },
    });
    await agent.start({ input: userInput('随便说点什么') });

    expect((await statusOf(store, 'j-old'))?.status).toBe('in_progress');
  });

  it('不给 work 配置时整块不装，回收也不发生——它跟着工作项走', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const store = storeOf(fixture, { lifecycleId: 'life-now' });
    await seedOrphan(store);

    const agent = createAgent(fixture.run, BASE);
    await agent.start({ input: userInput('随便说点什么') });

    expect((await statusOf(store, 'j-old'))?.status).toBe('in_progress');
  });
});

/**
 * 能力块自带的执行者那一档（**团队成员就是这个形状**）。
 *
 * 不 import `@topos/plugin-team`：工作项这一层不认识团队，而这里要的只是
 * `ExtensionAssignee` 这个信封本身。
 */
const MEMBER_SHAPED: WorkItem = {
  id: 'm1',
  parentId: 'p',
  title: '派给某位成员的活',
  status: 'in_progress',
  scope: 'session',
  assignee: { kind: 'extension', extKind: 'demo.worker', params: { who: '甲' } },
  origin: { kind: 'model' },
};

const SERIAL_PARENT: WorkItem = {
  id: 'p',
  title: '一层串行的活',
  status: 'pending',
  scope: 'session',
  assignee: { kind: 'self' },
  origin: { kind: 'model' },
};

describe('盖章：本次运行推进的项，盘上说得出是谁在跑', () => {
  it('经这次装配那一份存储推进到进行中，落盘的记录带着本实例的标识', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const store = storeOf(fixture, { lifecycleId: 'life-now' });
    await store.apply([
      { kind: 'create', item: SERIAL_PARENT },
      { kind: 'create', item: { ...MEMBER_SHAPED, status: 'pending' } },
    ]);

    const entered = await store.apply([{ kind: 'update', id: 'm1', status: 'in_progress' }]);

    expect(entered.ok).toBe(true);
    // 判据落在**盘上**：`workStoreFor` 少包一层的话，这里是 `undefined`，
    // 而没有任何别的用例会因此变红——那正是这个洞此前活了这么久的原因。
    expect((await statusOf(store, 'm1'))?.lifecycleId).toBe('life-now');
  });

  it('不给实例标识就不盖章——与"不给就不回收"是同一个条件', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const store = storeOf(fixture, {});
    await store.apply([
      { kind: 'create', item: SERIAL_PARENT },
      { kind: 'create', item: { ...MEMBER_SHAPED, status: 'pending' } },
    ]);

    await store.apply([{ kind: 'update', id: 'm1', status: 'in_progress' }]);

    expect((await statusOf(store, 'm1'))?.lifecycleId).toBeUndefined();
  });
});

/**
 * **冷启动**：sidecar 重启之后，上一个实例派出去的那条成员项收不收得掉、
 * 它钉住的同层其余项放不放得开。
 *
 * 判据落在"同层下一项能不能真的进 `in_progress`"上，不落在"孤儿变成了 failed"：
 * 后者对一个只改状态、却没解开 `layer-busy` 的实现完全免疫，而用户看得见的症状恰恰是
 * 后面那些活一条都推不动。**回收前先取一次证**，否则这条用例对一棵本来就没锁上的树
 * 也照样绿。
 */
describe('冷启动：上一个实例派出去的成员项', () => {
  it('被收成 failed，同层下一项当场推得动了', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const store = storeOf(fixture, { lifecycleId: 'life-now' });
    await store.apply([
      { kind: 'create', item: SERIAL_PARENT },
      { kind: 'create', item: { ...MEMBER_SHAPED, lifecycleId: 'life-dead' } },
      { kind: 'create', item: { ...MEMBER_SHAPED, id: 'm2', status: 'pending' } },
    ]);
    const blocked = await store.apply([{ kind: 'update', id: 'm2', status: 'in_progress' }]);
    expect(blocked.ok).toBe(false);
    expect(blocked.ok ? undefined : blocked.code).toBe('layer-busy');

    const agent = createAgent(fixture.run, {
      ...BASE,
      extensions: { [WORK_CONFIG_KEY]: { lifecycleId: 'life-now' } },
    });
    await agent.start({ input: userInput('随便说点什么') });

    const orphan = await statusOf(store, 'm1');
    expect(orphan?.status).toBe('failed');
    expect(orphan?.terminalReason).toContain(ORPHAN_RECLAIM_MARKER);
    expect(orphan?.terminalReason).toContain('life-dead');
    const freed = await store.apply([{ kind: 'update', id: 'm2', status: 'in_progress' }]);
    expect(freed.ok).toBe(true);
  });
});
