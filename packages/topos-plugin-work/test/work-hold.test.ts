/**
 * **`hold`：这一项先摆着，别交出去**（`topos-team-orchestration` D5）。
 *
 * ## 它为什么必须存在
 *
 * 调度器那一侧的缺省从「只推已经声明了前置的项」改成「派得出去的一律推」之后，
 * 「先把三件事摆好、想清楚了再一起交出去」这个意图**在树上再也表达不出来**——
 * 建项这个动作本身就成了交出去的意思。`hold` 是那句话的落点，且**只能是一个字段**：
 * 靠标题里写一句"先别做"是表达不了的，没有任何一处读得懂它。
 *
 * ## 三条形状
 *
 *  1. **它不是一道闸。** 树上一条判定都不读它——调用方手动推进一个 `hold` 的项照样
 *     推得动。它只对**自动派发**说话（判据在 `@topos/plugin-team` 的 `auto-dispatch.ts`）。
 *     做成闸的话，一个压着的项就再也开不了工，而"压着"与"作废"是两件事。
 *  2. **它不上线**（`WorkItemView` 没有这一栏）：参考图上没有这一格，多一栏就多一次
 *     协议变更，而端上今天没有任何一处消费它。
 *  3. **建项与更新两条路都要有**。只给建项那一条的话，`hold` 就是一个上得去下不来的
 *     闩——而"想好了"正是它存在的全部理由。
 */
import { describe, expect, it } from 'vitest';

import { workItemViewOf } from '@/publish';
import { createWorkTools } from '@/tools';
import { applyWorkOperation, applyWorkOperations } from '@/tree';
import type { Tool, ToolContext } from '@core/tools/types';
import type { WorkApplyResult, WorkItem, WorkStore } from '@/types';

const CTX = {} as ToolContext;

function item(id: string, over: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    title: `任务 ${id}`,
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
    ...over,
  };
}

function expectOk(result: WorkApplyResult): Extract<WorkApplyResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(`期望通过，实际被拒：${result.code} ${result.message}`);
  }
  return result;
}

/** 一份只记账的存储：工具面把什么落下去了，用例直接看。 */
function recordingStore(): { readonly store: WorkStore; items(): readonly WorkItem[] } {
  let items: readonly WorkItem[] = [];
  return {
    store: {
      load: async () => items,
      apply: async (operations): Promise<WorkApplyResult> => {
        const result = applyWorkOperations(items, operations);
        if (result.ok) {
          items = result.items;
        }
        return result;
      },
    },
    items: () => items,
  };
}

function toolNamed(store: WorkStore, name: string): Tool {
  const found = createWorkTools({ store }).find((one) => one.name === name);
  if (found === undefined) {
    throw new Error(`没有这个工具：${name}`);
  }
  return found;
}

describe('work_create 的 hold 入参', () => {
  it('带 hold 建出来的项，树上带着这一格', async () => {
    const bench = recordingStore();

    const result = await toolNamed(bench.store, 'work_create').execute(
      { id: 't1', title: '先摆着', hold: true },
      CTX,
    );

    expect(result.ok).toBe(true);
    expect(bench.items()[0]?.hold).toBe(true);
  });

  /**
   * **只认真正的 `true`**，与 `parallelChildren` 在建项路上同一条判据：新项没有"既有的
   * 值"可覆盖，落一个 `false` 上去只会让树上多一个看着像决定、实际什么都不改的字段。
   * 更要紧的是端点会把没填的字段补成各种形状，`'false'` 这个字符串是个真值。
   */
  it('不带这一格、或者填了个看着像真的假值，树上都不留它', async () => {
    const bench = recordingStore();
    const create = toolNamed(bench.store, 'work_create');

    await create.execute({ id: 'a', title: '普通一项' }, CTX);
    await create.execute({ id: 'b', title: '填了个字符串', hold: 'false' }, CTX);
    await create.execute({ id: 'c', title: '明确不压着', hold: false }, CTX);

    expect(bench.items().map((one) => one.hold)).toEqual([undefined, undefined, undefined]);
  });
});

describe('work_update 的 hold 入参', () => {
  /** **想好了就把它放下来。** 少了这一条，`hold` 是个上得去下不来的闩。 */
  it('一次更新把 hold 撤掉', async () => {
    const bench = recordingStore();
    await toolNamed(bench.store, 'work_create').execute(
      { id: 't1', title: '先摆着', hold: true },
      CTX,
    );

    const result = await toolNamed(bench.store, 'work_update').execute(
      { id: 't1', hold: false },
      CTX,
    );

    expect(result.ok).toBe(true);
    expect(bench.items()[0]?.hold).toBe(false);
  });

  /** 反过来也走得通：一个已经建出来的项，事后压住。 */
  it('一次更新把 hold 加上去', async () => {
    const bench = recordingStore();
    await toolNamed(bench.store, 'work_create').execute({ id: 't1', title: '普通一项' }, CTX);

    await toolNamed(bench.store, 'work_update').execute({ id: 't1', hold: true }, CTX);

    expect(bench.items()[0]?.hold).toBe(true);
  });

  /**
   * **更新这条路也只认真正的布尔。**
   *
   * 建项那条路有一条用例守着（`hold: 'false'` 不落盘），更新这条路此前**只测过真布尔**
   * ——把 `typeof hold === 'boolean'` 改成 `hold as boolean` 全绿。而这一格的代价是
   * 不对称的：端点把布尔补成字符串时，`'false'` 会落盘成一个**真值字符串**，
   * 而自动派发判的是 `item.hold === true`（严格相等）——于是那一项既没被真的放下来、
   * 又不再被压着，**压着的项照样被派出去**，且没有任何一处说得出为什么。
   *
   * 两个方向都钉：`'false'` 不许把 `true` 顶掉，`'true'` 也不许被当成一次压住。
   */
  it('更新时填了个看着像布尔的字符串，这一格一个字不动', async () => {
    const bench = recordingStore();
    const create = toolNamed(bench.store, 'work_create');
    await create.execute({ id: 'held', title: '先摆着', hold: true }, CTX);
    await create.execute({ id: 'free', title: '没压着' }, CTX);
    const update = toolNamed(bench.store, 'work_update');

    await update.execute({ id: 'held', hold: 'false' }, CTX);
    await update.execute({ id: 'free', hold: 'true' }, CTX);

    // 落盘的必须仍然是布尔（或者压根没这一格），绝不能是字符串。
    expect(bench.items().map((one) => one.hold)).toEqual([true, undefined]);
  });

  /**
   * **不给这一格就是"这次不动它"**，不是"改成假"。与 `parallelChildren` 在更新路上
   * 同一套三态约定：混为一谈的话，一次改标题的更新会顺手把压着的项放出去。
   */
  it('一次改标题的更新不会顺手把 hold 抹掉', async () => {
    const bench = recordingStore();
    await toolNamed(bench.store, 'work_create').execute(
      { id: 't1', title: '先摆着', hold: true },
      CTX,
    );

    await toolNamed(bench.store, 'work_update').execute({ id: 't1', title: '换个标题' }, CTX);

    expect(bench.items()[0]?.hold).toBe(true);
    expect(bench.items()[0]?.title).toBe('换个标题');
  });
});

describe('hold 的运行时条件写', () => {
  it('条件前态不进入模型工具 schema', () => {
    const update = toolNamed(recordingStore().store, 'work_update');
    const fields = Object.keys(update.inputSchema.properties);

    expect(fields).not.toContain('ifHold');
    expect(fields).not.toContain('ifStatus');
    expect(fields).not.toContain('ifAssignee');
    expect(fields).not.toContain('ifLifecycleId');
    expect(fields).not.toContain('ifAttempt');
    expect(fields).not.toContain('attempt');
  });

  it('区分字段缺席与明确 false，前态不一致时拒绝写入', () => {
    const absent = item('absent');
    const explicitFalse = item('false', { hold: false });

    expect(
      applyWorkOperation([absent], {
        kind: 'update',
        id: absent.id,
        title: '允许更新',
        ifHold: null,
      }).ok,
    ).toBe(true);
    expect(
      applyWorkOperation([explicitFalse], {
        kind: 'update',
        id: explicitFalse.id,
        title: '不应更新',
        ifHold: null,
      }),
    ).toMatchObject({ ok: false, code: 'stale-write' });
    expect(
      applyWorkOperation([absent], {
        kind: 'update',
        id: absent.id,
        title: '不应更新',
        ifHold: false,
      }),
    ).toMatchObject({ ok: false, code: 'stale-write' });
  });
});

describe('hold 不是一道闸', () => {
  /**
   * 树上一条判定都不读它。**压着的项手动照样推得动**——"压着"说的是"自动派发别碰它"，
   * 不是"这一项作废了"。做成闸的话，那个意图就再也表达不出来。
   */
  it('一个 hold 的项照样能被显式推进到进行中', () => {
    const items = expectOk(
      applyWorkOperation([], { kind: 'create', item: item('t1', { hold: true }) }),
    ).items;

    const result = expectOk(
      applyWorkOperation(items, { kind: 'update', id: 't1', status: 'in_progress' }),
    );

    expect(result.items[0]?.status).toBe('in_progress');
  });
});

describe('hold 不上线', () => {
  /**
   * **参考图上没有这一格**，端上今天也没有任何一处消费它。多一栏就多一次协议变更，
   * 而协议变更是要抬次版本、要两端一起改的东西。
   */
  it('工作项视图里没有这一栏', () => {
    const view = workItemViewOf(item('t1', { hold: true }));

    expect(Object.keys(view)).not.toContain('hold');
  });
});
