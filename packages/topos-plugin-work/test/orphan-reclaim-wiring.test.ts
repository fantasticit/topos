/**
 * 起跑之前先收掉上一个实例留下的孤儿作业（P5 `topos-work-tree` §5.7 的接线那一半）。
 *
 * 判定与留痕本身在 `test/work/reclaim.test.ts` 里钉过了。这里只钉**接线**，
 * 因为它有一个自己的失效方式：`reclaimOrphanJobs` 写得再对，组合根不调它就等于
 * 没有——而这件事没有任何现象，只会表现为「模型建了个项，被告知这一层有人占着位，
 * 而那个人早就不在了」（`layer-busy` 认的是 `in_progress`，孤儿正好卡在那个状态）。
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
