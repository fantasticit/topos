/**
 * 调度主循环与**插件进程态交出来的 store** 合不合得上——这一份是 Wire，不是语义。
 *
 * ## 拆成两份的理由
 *
 * 语义那一半（到点触发、幂等、跳过留痕、一轮跑完就报数）由同包的
 * `test/node/loop.test.ts` 守住；这里验证进程态 store 与循环的真实接线。
 *
 * `automationStoreFor(owner)` 交出来的东西喂进 `startScheduleLoop` 后必须跑得通。
 * 两端现在都属于 Automation 插件，不再要求 Host 测试树反向 import 插件实现。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { type AutomationTask } from '@/index.js';
import { automationStoreFor } from '@/node/host-state.js';
import { startScheduleLoop, type ScheduleLoopController } from '@/node/index.js';
import { automationTaskKey } from '@/node/user-data.js';

/** 2026-06-01T12:00:00Z。所有窗口都从这里推。 */
const T0 = Date.UTC(2026, 5, 1, 12, 0, 0);

const loops: ScheduleLoopController[] = [];
const opened: Array<{ process: ProcessContext; dir: string }> = [];

afterEach(async () => {
  for (const one of loops.splice(0)) {
    one.stop();
  }
  for (const entry of opened.splice(0)) {
    entry.process.dispose();
    await rm(entry.dir, { recursive: true, force: true });
  }
});

async function runtime(): Promise<ProcessContext> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-loop-state-'));
  const process = createProcessContext({ home: dir, homedir: dir });
  opened.push({ process, dir });
  return process;
}

function taskOf(overrides: Partial<AutomationTask> = {}): AutomationTask {
  return {
    taskId: 'daily',
    name: '每日汇总',
    enabled: true,
    workspaceId: 'w1',
    prompt: '汇总昨天的进展',
    approvedMode: 'read-only',
    networkRead: false,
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

describe('插件进程态 store 与调度主循环合得上', () => {
  /**
   * **接缝两端分属两个包之后，这一条是它们真的对得上的唯一证据。**
   *
   * 装配那一侧（`automationStoreFor`）读的是宿主的 `DocStore` 与 `EventStore`，
   * 而循环认的是 `ScheduleLoopStore` 那五个方法。类型对得上不等于跑得通：落点算错
   * 一段路径，两边都编译得过，现象是"任务存进去了、调度一条都看不见"。
   */
  it('进程数据根上的任务，到点被交出去，且盘上留下一条认领记录', async () => {
    const process = await runtime();
    const store = automationStoreFor({ process, userId: 'local' });
    await store.writeTask(taskOf());
    const rig = rigOn(store);

    await rig.loop.tick();

    expect(rig.dispatched).toEqual([T0]);
    expect((await store.listRuns('daily')).map((one) => one.status)).toEqual(['claimed']);
    expect(rig.rounds.count).toBe(1);
  });

  /**
   * **手工改坏的那一份走的是真实字节路径。**
   *
   * 绕开 `writeTask` 直接往进程的 `DocStore` 写字节——用户拿编辑器改坏它就是这个
   * 形态。语义（逐条留痕、其余照跑、去重）由插件那份用例守；这里守的是"真实
   * 读写路径上，坏文档确实到得了循环手里"。
   */
  it('盘上一份坏掉的任务文档：其余任务照常触发，且照常报数', async () => {
    const process = await runtime();
    const userId = 'local';
    const store = automationStoreFor({ process, userId });
    await store.writeTask(taskOf({ taskId: 'good' }));
    await process.docs.write(
      automationTaskKey(userId, 'broken'),
      JSON.stringify({ ...taskOf({ taskId: 'broken' }), graceSeconds: -1 }),
    );
    const rig = rigOn(store);

    await rig.loop.tick();

    expect(rig.dispatched).toEqual([T0]);
    expect(rig.errors).toHaveLength(1);
    expect(rig.rounds.count).toBe(1);
  });
});
