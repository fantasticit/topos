/**
 * **冷启动**（`topos-team-activity` 已知口子：成员项没有冷启动恢复）。
 *
 * `MemberRegistry` 是纯内存的：sidecar 一重启，一条派出去的成员项在树上仍写着
 * `in_progress`，而握着它的那个进程早就没了。它既不会自己收尾，也靠 `gates.ts` 的
 * `layer-busy` 把同层其余项一起钉死——现象是「模型建了个项，被告知这一层有人占着位，
 * 而那个人早就不在了」。二期的自动派发把这个洞的触发频率抬高了一个量级。
 *
 * ## 为什么这条用例必须落在 `plugin-team`
 *
 * 机制那一半（盖章 + 孤儿判定 + 回收）整个在 `@topos/plugin-work` 里，也在那边钉过了；
 * 但那边用的是一个**匿名的** `ExtensionAssignee`（工作项这一层按设计不认识团队）。
 * 而这个洞真正的形状是「**成员项**捞不到」——此前的判据写死 `assignee.kind === 'job'`，
 * 成员项走的是信封，一条都不匹配。因此这一条钉的是：拿**真的 `memberAssignee()`**
 * 建出来的项，经**真的团队装配**跑一遍，那两半确实对得上。
 *
 * 判据一律落在**盘上那棵树**与**同层下一项推不推得动**上：后者才是用户看得见的症状，
 * 而一个"只改状态、没解开名额"的实现对前者完全免疫。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { AgentConfig } from '@core/composition/agent';
import {
  ORPHAN_RECLAIM_MARKER,
  workStoreFor,
  type WorkItem,
  type WorkStore,
} from '@topos/plugin-work';

import { memberAssignee, type TeamConfig } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep } from './support/loop';
import { wiring } from './support/wiring';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  charter: '把这一稿交出去。',
  leader: 'planner',
  members: [
    { name: '撰稿', expert: 'writer', writable: true },
    { name: '核查', expert: 'fact-checker' },
  ],
};

/** 这次运行自称是谁。**孤儿判定的另一半就是它**。 */
const HERE = 'life-now';
/** 上一个 sidecar。它已经不在了。 */
const DEAD = 'life-dead';

/** 一层串行的父项：同层名额只有一个，孤儿钉住的就是这一格。 */
const PARENT: WorkItem = {
  id: 'p',
  title: '这一稿的活',
  status: 'pending',
  scope: 'session',
  assignee: { kind: 'self' },
  origin: { kind: 'model' },
};

function forMember(id: string, member: string, patch: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    parentId: 'p',
    title: `${id} 这一项`,
    status: 'pending',
    scope: 'session',
    assignee: memberAssignee(TEAM.name, member),
    origin: { kind: 'model' },
    ...patch,
  };
}

/**
 * 这次运行那份装配 + 那份存储。
 *
 * **必须是同一个实例**（`workStoreFor` 按运行记一份）：用例另建一份的话，它断言的那棵树
 * 与扩展真正动过的那棵不是同一棵，而这种用例会绿着测一件没发生的事。
 */
async function makeWired(): Promise<{
  store: WorkStore;
  config: AgentConfig;
  fixture: AgentFixture;
}> {
  const created = await makeAgentFixture({ attempts: [textStep('知道了')] });
  fixture = created;
  const config = {
    modelName: 'm',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    ...wiring({
      team: { actor: { team: TEAM.name, role: 'leader' }, config: TEAM },
      work: { lifecycleId: HERE },
    }),
  } as AgentConfig;
  const store = workStoreFor(created.run, config);
  if (store === undefined) {
    throw new Error('这条用例要一份工作项存储');
  }
  return { store, config, fixture: created };
}

async function itemOf(store: WorkStore, id: string): Promise<WorkItem | undefined> {
  return (await store.load()).find((one) => one.id === id);
}

describe('成员项的冷启动恢复', () => {
  it('推进到进行中的成员项，盘上说得出是哪个实例在跑它', async () => {
    const wired = await makeWired();
    await wired.store.apply([
      { kind: 'create', item: PARENT },
      { kind: 'create', item: forMember('m1', '撰稿') },
    ]);

    const entered = await wired.store.apply([{ kind: 'update', id: 'm1', status: 'in_progress' }]);

    expect(entered.ok).toBe(true);
    // 没有这一章，重启之后那一项就再也判不出是不是孤儿——它会永久停在进行中。
    expect((await itemOf(wired.store, 'm1'))?.lifecycleId).toBe(HERE);
  });

  it('上一个实例留下的成员项被收成 failed，那个人名下的下一项当场推得动了', async () => {
    const wired = await makeWired();
    await wired.store.apply([
      { kind: 'create', item: PARENT },
      // 上一个 sidecar 派出去、还没来得及收场的那一条。
      {
        kind: 'create',
        item: forMember('m1', '撰稿', { status: 'in_progress', lifecycleId: DEAD }),
      },
      /*
       * **m2 派给同一个人**（`topos-team-orchestration` D4）。此前它派给另一位、
       * 靠"同层已经有人在跑"被钉住——而并发单位改成人之后，那条钉子换了一个人才拧得上：
       * 另一位的活现在**本来就该放行**，那样这条用例的"先取证"步骤会取到一份空证据。
       */
      { kind: 'create', item: forMember('m2', '撰稿') },
    ]);

    // **先取证**：不证明它当时确实被钉住的话，这条用例对一棵本来就没锁上的树也照样绿。
    const blocked = await wired.store.apply([{ kind: 'update', id: 'm2', status: 'in_progress' }]);
    expect(blocked.ok).toBe(false);
    expect(blocked.ok ? undefined : blocked.code).toBe('layer-busy');

    await wired.fixture
      .agent(wired.config)
      .start({ input: [{ type: 'user.message', text: '继续' }] });

    const orphan = await itemOf(wired.store, 'm1');
    expect(orphan?.status).toBe('failed');
    // 判据是常量而不是文案：`terminalReason` 是自由文本，钉句子等于钉文案。
    expect(orphan?.terminalReason).toContain(ORPHAN_RECLAIM_MARKER);
    expect(orphan?.terminalReason).toContain(DEAD);
    const freed = await wired.store.apply([{ kind: 'update', id: 'm2', status: 'in_progress' }]);
    expect(freed.ok).toBe(true);
  });

  it('持有者就是本实例的成员项一条都不动——那是自己这会儿正派出去的活', async () => {
    const wired = await makeWired();
    await wired.store.apply([
      { kind: 'create', item: PARENT },
      {
        kind: 'create',
        item: forMember('m1', '撰稿', { status: 'in_progress', lifecycleId: HERE }),
      },
    ]);

    await wired.fixture
      .agent(wired.config)
      .start({ input: [{ type: 'user.message', text: '继续' }] });

    expect((await itemOf(wired.store, 'm1'))?.status).toBe('in_progress');
  });
});
