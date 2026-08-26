/**
 * **`workStoreFor` 那几层的装配顺序，哪一处真有后果。**
 *
 * 起因是一条**假注释**：`runtime.ts` 上写着「盖章在最外面……它在里面的话，落盘的记录上
 * 没有持有者」，读起来像一条裁决。复审实测把盖章层挪到最内层，本包 442 条用例**一条都
 * 不红**——因为盖章是一层纯粹的操作改写，只要它在链上任意一环，改写都会一路传到裸的
 * 那一份。那句论证没有任何东西支撑，注释已按实情改掉。
 *
 * 剩下的那半条**是真的**，本文件把它钉住：**帧先出、活后起**。它此前也没有用例——
 * 把发帧与派活两层对调，442 条同样全绿。
 *
 * ## 判据为什么是"顺序"而不是"发了没有 / 派了没有"
 *
 * 两层都在、都跑了，是既有用例已经覆盖的（`work-store-identity.test.ts` 守发帧，
 * `work-dispatch.test.ts` 守派活）。**对调之后那两条仍然全绿**：帧照发、活照派，
 * 只是先后反了。反了的后果全在界面上——`member.started` 跑在「这一项进了进行中」
 * 那一帧前面，用户看到的是"某个成员正在做一件还没开始的事"。所以判据只能落在
 * **同一条时间线上谁先谁后**。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { AgentEvent } from '@core/protocol/events';

import { WORK_CONFIG_KEY, workStoreFor } from '@/index';
import { createWorkExecutorRegistry } from '@/executors';
import type { WorkItem } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 这条项指派给一个真有执行体的支，否则派发那一层根本不会被叫到。 */
const ITEM: WorkItem = {
  id: 'w1',
  title: '要被推进的那一项',
  status: 'pending',
  scope: 'session',
  assignee: { kind: 'job', command: 'echo hi' },
  origin: { kind: 'model' },
} as WorkItem;

/**
 * 一条**共用的时间线**：发帧与派活各往里追加一笔。
 *
 * 分成两个数组各自断言长度是测不出顺序的——那正是这两层对调之后仍然全绿的原因。
 */
async function makeTimeline(): Promise<readonly string[]> {
  fixture = await makeAgentFixture({ attempts: [] });
  const timeline: string[] = [];
  const executors = createWorkExecutorRegistry({
    onStalled: (one) => {
      throw new Error(`不该停摆：${one.kind} / ${one.workId}`);
    },
    executors: {
      job: {
        start: () => {
          timeline.push('派活');
        },
      },
    },
  });
  const store = workStoreFor(fixture.run, {
    extensions: { [WORK_CONFIG_KEY]: { executors, lifecycleId: 'life-1' } },
    events: (event: AgentEvent) => {
      if (event.type.startsWith('work.')) {
        timeline.push('发帧');
      }
    },
  });
  if (store === undefined) {
    throw new Error('装配没给出存储');
  }
  await store.apply([{ kind: 'create', item: ITEM }]);
  timeline.length = 0; // 建项那一轮的基线帧不是本用例要看的东西。
  await store.apply([{ kind: 'update', id: 'w1', status: 'in_progress' }]);
  return timeline;
}

describe('工作项存储的装配顺序', () => {
  /**
   * **对调两层就红**：那时时间线是 `['派活', '发帧']`。
   *
   * 断言整条时间线而不是"派活的下标大于发帧的下标"：后者在"某一层压根没跑"时
   * 会拿到 `-1`，于是一次真正的接线断裂可能反而绿着。
   */
  it('帧先出、活后起：界面看到"进了进行中"，才轮到执行体被叫起来', async () => {
    expect(await makeTimeline()).toEqual(['发帧', '派活']);
  });
});
