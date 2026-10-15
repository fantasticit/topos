/**
 * **基线帧说的是「这一轮开始前树上是什么样」，不是「这一轮发生了什么」。**
 *
 * 发布器每次运行新建一份（`composition/tools.ts` 随 `createToolSuite` 造），
 * 那一轮第一次读写工作项就发一帧 `reset` 基线。问题在于**第一次写**这条路：基线是拿
 * `apply` 之后的结果发的，于是这一轮刚建出来的项被裹进了快照——快照里"上一轮留下的"
 * 与"这一轮刚建的"再也分不开。
 *
 * 分不开的代价落在界面上：客户端只能二选一，要么把整棵树当成这一轮发生的事画进流水
 * （用户实测原话：「新的轮次里会展示之前没有完成的任务」），要么把这一轮真建出来的项
 * 一起漏掉。两条都错，而错的根在这里——一帧同时说了两句话。
 */
import { describe, expect, it } from 'vitest';

import { publishingWorkStore } from '@/publish';
import type { WorkDeltaEvent } from '@/wire/view';

import { deltasOf } from './support/frames';
import type { WorkApplyResult, WorkItem, WorkStore } from '@/index';

function itemOf(id: string, title: string): WorkItem {
  return {
    id,
    title,
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
  };
}

/** 只记内容的存储替身：这条链要验的是发布器发了什么，不是落盘怎么折叠。 */
function fakeStore(initial: readonly WorkItem[]): WorkStore {
  let items = [...initial];
  return {
    async load(): Promise<readonly WorkItem[]> {
      return items;
    },
    async apply(operations): Promise<WorkApplyResult> {
      const changed: string[] = [];
      for (const operation of operations) {
        if (operation.kind === 'create') {
          items = [...items, operation.item];
          changed.push(operation.item.id);
        }
      }
      return { ok: true, items, changed };
    },
  };
}

function collect(initial: readonly WorkItem[]): {
  readonly store: WorkStore;
  readonly seen: readonly WorkDeltaEvent[];
} {
  const seen: WorkDeltaEvent[] = [];
  return {
    store: publishingWorkStore({
      store: fakeStore(initial),
      emit: (event) => seen.push(...deltasOf([event])),
    }),
    seen,
  };
}

const idsOf = (event: WorkDeltaEvent | undefined): readonly string[] =>
  (event?.added ?? []).map((item) => item.id);

describe('这一轮第一次写工作项', () => {
  it('基线只装上一轮留下的，这一轮新建的走增量', async () => {
    const { store, seen } = collect([itemOf('w1', '上一轮没做完的事')]);

    await store.apply([{ kind: 'create', item: itemOf('w2', '这一轮的活') }]);

    expect(seen.map((event) => [event.reset === true, idsOf(event)])).toEqual([
      [true, ['w1']],
      [false, ['w2']],
    ]);
  });

  it('这一轮开始前树是空的：没有基线可发，只发这一轮的新增', async () => {
    const { store, seen } = collect([]);

    await store.apply([{ kind: 'create', item: itemOf('w1', '这一轮的活') }]);

    expect(seen.map((event) => [event.reset === true, idsOf(event)])).toEqual([[false, ['w1']]]);
  });

  it('先读后写照旧只发一次基线——读那一次已经把前态说完了', async () => {
    const { store, seen } = collect([itemOf('w1', '上一轮没做完的事')]);

    await store.load();
    await store.apply([{ kind: 'create', item: itemOf('w2', '这一轮的活') }]);

    expect(seen.map((event) => [event.reset === true, idsOf(event)])).toEqual([
      [true, ['w1']],
      [false, ['w2']],
    ]);
  });
});
