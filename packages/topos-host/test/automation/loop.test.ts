/**
 * 调度主循环与**宿主装出来的那份 store** 合不合得上——这一份是 Wire，不是语义。
 *
 * ## 拆成两份的理由
 *
 * `loop.ts` 与 `store.ts` 已经搬进 `@topos/plugin-automation`，语义那一半
 * （到点触发、幂等、跳过留痕、一轮跑完就报数）跟着搬到那边的
 * `test/node/loop.test.ts`——插件用例 import 宿主是禁止的，不搬则本包的
 * `loop.ts` 零覆盖（`design.md` §10.2）。
 *
 * **留在这里的只有真宿主答得了的那些**：`automationStoreFor(host)` 交出来的东西，
 * 喂进 `startScheduleLoop` 之后到底跑不跑得通。搬家之后这条接缝的两端分属两个包，
 * 中间只剩装配这一处——而装配正是搬家最容易悄悄改坏的地方。
 *
 * 更上面那一层（`startDaemon()` 里真的起了这个循环、且它真的调了 `markScheduled()`）
 * 在 `loop-wire.test.ts`，那一份一个字都没动。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { automationTaskKey, type AutomationTask } from '@topos/plugin-automation';
import { startScheduleLoop, type ScheduleLoopController } from '@topos/plugin-automation/node';

import { automationStoreFor } from '@topos/plugin-automation/node/host-state';

import { withHost } from '../support.js';

/** 2026-06-01T12:00:00Z。所有窗口都从这里推。 */
const T0 = Date.UTC(2026, 5, 1, 12, 0, 0);

const loops: ScheduleLoopController[] = [];

afterEach(() => {
  for (const one of loops.splice(0)) {
    one.stop();
  }
});

function taskOf(overrides: Partial<AutomationTask> = {}): AutomationTask {
  return {
    taskId: 'daily',
    name: '每日汇总',
    enabled: true,
    workspaceId: 'w1',
    prompt: '汇总昨天的进展',
    approvedMode: 'read-only',
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'interval', every: 5, unit: 'minutes', anchorEpochMs: T0 },
    ...overrides,
  };
}

interface Rig {
  readonly dispatched: number[];
  readonly rounds: { count: number };
  readonly errors: unknown[];
  readonly loop: ScheduleLoopController;
}

/**
 * 起一个循环。**定时器接缝换成一个不排任何东西的空实现**：本文件靠 `loop.tick()`
 * 手动推拍——固定墙钟 sleep 在本仓不算等待。
 */
function rigOn(store: Parameters<typeof startScheduleLoop>[0]['store']): Rig {
  const dispatched: number[] = [];
  const rounds = { count: 0 };
  const errors: unknown[] = [];
  const loop = startScheduleLoop({
    store,
    now: () => T0,
    /*
     * **持锁的那一档。** `startScheduleLoop` 要出示单实例锁才起得来
     * （`topos-plugin-automation` design §6.1），本文件测的是循环自己的语义，
     * 所以给一把最小的真句柄——**不是 `as` 出来的赝品**：那条闸要的 `release`
     * 是个函数，正是用来挡赝品的。
     */
    lock: { ok: true, release: () => Promise.resolve() },
    dispatch: async (_task, window) => {
      dispatched.push(window.startEpochMs);
    },
    tickIntervalMs: 30_000,
    schedule: () => () => undefined,
    onRoundComplete: () => {
      rounds.count += 1;
    },
    onError: (error) => errors.push(error),
  });
  loops.push(loop);
  return { dispatched, rounds, errors, loop };
}

describe('宿主装出来的 store 与调度主循环合得上', () => {
  /**
   * **接缝两端分属两个包之后，这一条是它们真的对得上的唯一证据。**
   *
   * 装配那一侧（`automationStoreFor`）读的是宿主的 `DocStore` 与 `EventStore`，
   * 而循环认的是 `ScheduleLoopStore` 那五个方法。类型对得上不等于跑得通：落点算错
   * 一段路径，两边都编译得过，现象是"任务存进去了、调度一条都看不见"。
   */
  it('宿主数据根上的任务，到点被交出去，且盘上留下一条认领记录', async () => {
    await withHost(async (host) => {
      const store = automationStoreFor(host);
      await store.writeTask(taskOf());
      const rig = rigOn(store);

      await rig.loop.tick();

      expect(rig.dispatched).toEqual([T0]);
      expect((await store.listRuns('daily')).map((one) => one.status)).toEqual(['claimed']);
      expect(rig.rounds.count).toBe(1);
    });
  });

  /**
   * **手工改坏的那一份走的是宿主真实的字节路径。**
   *
   * 绕开 `writeTask` 直接往宿主的 `DocStore` 写字节——用户拿编辑器改坏它就是这个
   * 形态。语义（逐条留痕、其余照跑、去重）由插件那份用例守；这里守的是"宿主那条
   * 读写路径上，坏文档确实到得了循环手里"。
   */
  it('宿主盘上一份坏掉的任务文档：其余任务照常触发，且照常报数', async () => {
    await withHost(async (host) => {
      const store = automationStoreFor(host);
      await store.writeTask(taskOf({ taskId: 'good' }));
      await host.process.docs.write(
        automationTaskKey(host.userId, 'broken'),
        JSON.stringify({ ...taskOf({ taskId: 'broken' }), graceSeconds: -1 }),
      );
      const rig = rigOn(store);

      await rig.loop.tick();

      expect(rig.dispatched).toEqual([T0]);
      expect(rig.errors).toHaveLength(1);
      expect(rig.rounds.count).toBe(1);
    });
  });
});
