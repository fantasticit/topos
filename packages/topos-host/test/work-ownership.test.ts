/**
 * **写工作项之前那两道闸**（`topos-team-activity` 已知口子的头两条）。
 *
 * 两条口子的形状不同，但根子是同一个：`plugin-work` 的写入路径**故意**不认识"团队"
 * 也不认识"谁还在跑"，于是「这一项现在归谁」与「它到底起来了没有」这两个问题在写入
 * 那一刻没有任何一处回答得了。答案只能由组合根给。
 *
 *  1. **改派期间旧成员的写回**：编排权（`authority.ts`）只接在工具面，而宿主的
 *     `settleMember` 直连 `store.apply`。团长把在飞的那一项改派给别人是一次合法操作，
 *     且没有任何一处 abort 掉旧成员——它跑完照样把终态写在别人的项上。
 *  2. **派发写成功、执行体起不来**：`dispatch.ts` 明写不改写落盘结果，于是那一项停在
 *     `in_progress`，靠同层名额把整层钉死。
 *
 * **判据全部落在真的一棵树上**（真 `createWorkStore` + 真不变量），不落在一个手写的
 * 假存储上：这两道闸的价值恰恰在于"写下去会变成什么"，而假存储对那一半完全免疫。
 */
import { describe, expect, it } from 'vitest';

import type { AppendResult, EventStore, SegmentInfo, StoredRecord, StreamId } from '@topos/core';
import {
  applyWorkOperation,
  createWorkSettler,
  createWorkStore,
  type WorkItem,
  type WorkStore,
} from '@topos/plugin-work';
import { memberAssignee, type TeamConfig } from '@topos/plugin-team';

import { rollbackStalled, settleGuard } from '@/work-ownership.js';

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  charter: '把这一稿交出去。',
  leader: 'planner',
  members: [
    { name: '撰稿', expert: 'writer' },
    { name: '核查', expert: 'fact-checker' },
  ],
};

/**
 * 进程内的事件存储。**只为把真的 `createWorkStore` 跑起来**——它要的只有 `append`
 * 与 `read` 两样，另外两个方法照接口补齐（少一个就只能靠 `as` 蒙混，而那会让下一次
 * 接口变化在这里静默通过）。
 */
function memoryEventStore(): EventStore<unknown> {
  const streams = new Map<StreamId, unknown[]>();
  const of = (stream: StreamId): unknown[] => {
    const found = streams.get(stream);
    if (found !== undefined) {
      return found;
    }
    const made: unknown[] = [];
    streams.set(stream, made);
    return made;
  };
  return {
    append(stream, records): Promise<AppendResult> {
      const bucket = of(stream);
      const from = bucket.length + 1;
      bucket.push(...records);
      return Promise.resolve({ from, to: bucket.length });
    },
    // eslint-disable-next-line @typescript-eslint/require-await
    async *read(stream, fromSeq = 0): AsyncIterable<StoredRecord<unknown>> {
      const bucket = [...of(stream)];
      for (let index = fromSeq; index < bucket.length; index += 1) {
        yield { seq: index + 1, value: bucket[index] };
      }
    },
    segments(): Promise<readonly SegmentInfo[]> {
      return Promise.resolve([]);
    },
    lastSeq(stream): Promise<number> {
      return Promise.resolve(of(stream).length);
    },
  };
}

function treeOf(): WorkStore {
  const events = memoryEventStore();
  return createWorkStore({
    session: { sessionId: 's1', streamId: 'session-s1', store: events },
    workspaceStore: events,
    applyOperation: applyWorkOperation,
  });
}

function itemOf(id: string, member: string): WorkItem {
  return {
    id,
    title: `${id} 这一项`,
    status: 'pending',
    scope: 'session',
    assignee: memberAssignee(TEAM.name, member),
    origin: { kind: 'model' },
  } as WorkItem;
}

/** 铺一条"派给某成员、已经进了进行中"的项，交回派出去那一刻的那一份。 */
async function dispatched(store: WorkStore, id: string, member: string): Promise<WorkItem> {
  const created = await store.apply([{ kind: 'create', item: itemOf(id, member) }]);
  expect(created.ok).toBe(true);
  const entered = await store.apply([{ kind: 'update', id, status: 'in_progress' }]);
  expect(entered.ok).toBe(true);
  const found = (await store.load()).find((item) => item.id === id);
  if (found === undefined) {
    throw new Error('铺设失败：树上没有这一项');
  }
  return found;
}

async function statusOf(store: WorkStore, id: string): Promise<WorkItem | undefined> {
  return (await store.load()).find((item) => item.id === id);
}

describe('收尾写回那道闸：改派之后，旧成员的结果不许落在别人的项上', () => {
  /**
   * **先把没有闸的那一刻钉死。**
   *
   * 这条不是背景说明，它是上面那条闸存在的**全部理由**：不先证明"直接写会写成什么"，
   * 下一条断言（闸拦住了）对一个根本不写盘的实现也照样绿。
   */
  it('没有闸时，旧成员的收尾把终态写在了已经归别人的那一项上', async () => {
    const store = treeOf();
    const item = await dispatched(store, 'w1', '撰稿');
    await store.apply([{ kind: 'update', id: 'w1', assignee: memberAssignee(TEAM.name, '核查') }]);

    const settler = createWorkSettler({ store, onRejected: () => undefined });
    await settler.settleMember(item.id, { status: 'completed' });

    const after = await statusOf(store, 'w1');
    expect(after?.status).toBe('done');
  });

  it('闸判出这一项已经不归它，于是那次写回压根不该发出去', async () => {
    const store = treeOf();
    const item = await dispatched(store, 'w1', '撰稿');
    await store.apply([{ kind: 'update', id: 'w1', assignee: memberAssignee(TEAM.name, '核查') }]);

    const verdict = await settleGuard({ store, team: TEAM, dispatched: item });

    // 拒绝里要说得出**是谁**被挡下的：一条只说"被拒了"的诊断答不出下一步找谁。
    expect(verdict).toEqual({ kind: 'reassigned', member: '撰稿' });
  });

  it('没改派时照旧放行——这道闸只挡改派，不挡正常收尾', async () => {
    const store = treeOf();
    const item = await dispatched(store, 'w1', '撰稿');

    expect(await settleGuard({ store, team: TEAM, dispatched: item })).toEqual({ kind: 'allow' });
  });

  /**
   * **判不出就放行，且这条方向是有意的。**
   *
   * 单人会话（没有团队配置）里这道闸没有支点。在那里改成"不写"，等于让一次装配差异
   * 静默吃掉每一条收尾结果——而这道闸本来要挡的是一件在单人会话里根本不会发生的事。
   */
  it('没有团队配置时放行：那时"归属"这件事没有支点', async () => {
    const store = treeOf();
    const item = await dispatched(store, 'w1', '撰稿');
    await store.apply([{ kind: 'update', id: 'w1', assignee: memberAssignee(TEAM.name, '核查') }]);

    expect(await settleGuard({ store, team: undefined, dispatched: item })).toEqual({
      kind: 'allow',
    });
  });

  /**
   * **「树上没有这一项」不是「被改派了」。**
   *
   * `authorize` 把这两件事判成同一个答案（工具面上"判不出归属就不放行"是对的——那条路
   * 上模型可以改道重试）。收尾这条路上后果相反：一条根本不在树上的项，该说的是
   * 「这份结局没有地方可写」（`createWorkSettler` 自己有那条带诊断码的出口），
   * 而不是「它已经改派给别人了」——后者会把一次装配事故说成一次正常的改派，
   * 用户据它去找一个根本不存在的新负责人。
   */
  it('树上根本没有这一项时放行，让收尾器自己去报「没有地方可写」', async () => {
    const store = treeOf();

    const verdict = await settleGuard({
      store,
      team: TEAM,
      dispatched: itemOf('missing', '撰稿'),
    });

    expect(verdict).toEqual({ kind: 'allow' });
    // 而那条出口真的说得出话——不然上面这条放行就成了一次静默丢弃。
    const rejections: string[] = [];
    const settler = createWorkSettler({
      store,
      onRejected: (one) => rejections.push(one.code ?? ''),
    });
    await settler.settleMember('missing', { status: 'completed' });
    expect(rejections).toEqual(['not-found']);
  });

  it('不是成员项时放行：后台作业没有"改派给别的成员"这回事', async () => {
    const store = treeOf();
    const created = await store.apply([
      {
        kind: 'create',
        item: { ...itemOf('w2', '撰稿'), assignee: { kind: 'job', command: 'true' } } as WorkItem,
      },
    ]);
    expect(created.ok).toBe(true);
    const item = (await store.load()).find((one) => one.id === 'w2');

    expect(await settleGuard({ store, team: TEAM, dispatched: item as WorkItem })).toEqual({
      kind: 'allow',
    });
  });
});

describe('起不来的项那道善后：让开名额，但只在动它是安全的时候', () => {
  const nobody = (): readonly string[] => [];

  it('记成失败并真的让开同层名额——否则同层其余项被它钉死', async () => {
    const store = treeOf();
    const item = await dispatched(store, 'w1', '撰稿');

    const outcome = await rollbackStalled({
      store,
      dispatched: item,
      inFlight: nobody,
      reason: '专家来源没配上',
    });

    expect(outcome).toEqual({ kind: 'rolled-back' });
    const after = await statusOf(store, 'w1');
    expect(after?.status).toBe('failed');
    // **成因要留在树上**：只翻个状态的话，事后没人答得出它为什么没跑。
    /* 判「说不说得出原因」，不判措辞——与 `work-reassigned-wire` 那条同一条理由。 */
    expect((after?.terminalReason ?? '').trim().length).toBeGreaterThan(0);
  });

  /**
   * **安全边界第一问：还在飞吗。** 这是代次凭据在这条路上的头号用途，而这里用的是
   * 一个此刻就问得到的事实——名册上有没有它。
   */
  it('此刻真有人在跑它时一个字都不动', async () => {
    const store = treeOf();
    const item = await dispatched(store, 'w1', '撰稿');

    const outcome = await rollbackStalled({
      store,
      dispatched: item,
      inFlight: () => ['w1'],
      reason: '起不来',
    });

    expect(outcome).toEqual({ kind: 'kept', why: 'running' });
    expect((await statusOf(store, 'w1'))?.status).toBe('in_progress');
  });

  /**
   * **安全边界第二问：执行者还是同一个吗。**（dsh 那句「期间团长改过派就不许动」。）
   *
   * 判据必须细到**成员名**：派发键（`topos.team.member`）在改派前后一字不差，只比派发键
   * 的实现对这条用例完全免疫——而它抹掉的正是团长刚做的那次改派。
   */
  it('期间被改派给别人时一个字都不动', async () => {
    const store = treeOf();
    const item = await dispatched(store, 'w1', '撰稿');
    await store.apply([{ kind: 'update', id: 'w1', assignee: memberAssignee(TEAM.name, '核查') }]);

    const outcome = await rollbackStalled({
      store,
      dispatched: item,
      inFlight: nobody,
      reason: '起不来',
    });

    expect(outcome).toEqual({ kind: 'kept', why: 'changed' });
    expect((await statusOf(store, 'w1'))?.status).toBe('in_progress');
  });

  /** **第三问：还在进行中吗。** 已经被收掉的项不许被这次善后改写成另一个终态。 */
  it('期间已经被收掉时一个字都不动', async () => {
    const store = treeOf();
    const item = await dispatched(store, 'w1', '撰稿');
    await store.apply([{ kind: 'update', id: 'w1', status: 'cancelled' }]);

    const outcome = await rollbackStalled({
      store,
      dispatched: item,
      inFlight: nobody,
      reason: '起不来',
    });

    expect(outcome).toEqual({ kind: 'kept', why: 'changed' });
    expect((await statusOf(store, 'w1'))?.status).toBe('cancelled');
  });

  it('树上根本没有这一项时也不动，且不当成"改成功了"', async () => {
    const store = treeOf();

    const outcome = await rollbackStalled({
      store,
      dispatched: itemOf('missing', '撰稿'),
      inFlight: nobody,
      reason: '起不来',
    });

    expect(outcome).toEqual({ kind: 'kept', why: 'changed' });
  });

  /**
   * **改不动就如实说改不动**：把一次被拒的写入报成"已经回滚"，用户会以为不用管它了，
   * 而那一项其实还钉在进行中。
   */
  it('写入被树拒掉时如实交出拒绝理由', async () => {
    const store = treeOf();
    const item = await dispatched(store, 'w1', '撰稿');
    const refusing: WorkStore = {
      load: () => store.load(),
      apply: () => Promise.resolve({ ok: false, code: 'illegal-transition', message: '树不收' }),
    };

    const outcome = await rollbackStalled({
      store: refusing,
      dispatched: item,
      inFlight: nobody,
      reason: '起不来',
    });

    expect(outcome).toEqual({ kind: 'failed', message: '树不收' });
  });
});
