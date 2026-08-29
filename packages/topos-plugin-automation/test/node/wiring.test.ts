/**
 * 组合根那一侧的装配：**一个「数据根 + 用户」一份 store**，以及"后台服务在不在"
 * 的四档翻译。
 *
 * ## 为什么"同一个引用"这件事值得一条用例
 *
 * `automationStoreFor` 的缓存不是为了省开销。`store.ts` 文件头第二条写着：
 * "同一个窗口只认领得到一次"今天唯一的依据是 `claimRun` 的**进程内串行队列**，
 * 而那条队列挂在 store 实例上。每次调用现造一个的话，调度主循环与模型手里的工具
 * 会各排各的队，谁也拦不住谁——**同一次触发被执行两次，而运行记录上看得见两条
 * 一模一样的认领，没有任何一处说得出为什么**。
 *
 * 断的是 `toBe`（引用相等）而不是 `toEqual`：两个各自独立、内容相同的 store 在
 * `toEqual` 下分不出来，而它们正是这条规矩要防的东西。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import {
  SCHEDULER_SILENT,
  automationStoreFor,
  automationTimeZone,
  captureAutomationDowntime,
  resolveSchedulerStatus,
  type AutomationSchedulerStatus,
} from '@/node/wiring.js';

const opened: Array<{ ctx: ProcessContext; dir: string }> = [];

afterEach(async () => {
  while (opened.length > 0) {
    const entry = opened.pop();
    if (entry === undefined) {
      continue;
    }
    entry.ctx.dispose();
    await rm(entry.dir, { recursive: true, force: true });
  }
});

async function home(): Promise<ProcessContext> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-wiring-'));
  const ctx = createProcessContext({ home: dir, homedir: dir });
  opened.push({ ctx, dir });
  return ctx;
}

describe('一个「数据根 + 用户」一份 store', () => {
  it('同一对坐标取两次，拿到的是同一个实例——串行队列因此只有一条', async () => {
    const ctx = await home();

    expect(automationStoreFor(ctx, 'local')).toBe(automationStoreFor(ctx, 'local'));
  });

  /**
   * **键是两样东西，不是一样。** `ProcessContext` 上没有 `userId`（用户是它下面的
   * 一层），只按数据根缓存的话，两个用户会共用同一份 store——而那份 store 的
   * `userId` 是造它时钉死的，于是后来的那个用户读写的是别人的任务目录。
   */
  it('同一个数据根、不同用户：两份不同的 store', async () => {
    const ctx = await home();

    expect(automationStoreFor(ctx, 'alice')).not.toBe(automationStoreFor(ctx, 'bob'));
  });

  it('不同数据根上的同一个用户也是两份', async () => {
    const one = await home();
    const other = await home();

    expect(automationStoreFor(one, 'local')).not.toBe(automationStoreFor(other, 'local'));
  });

  /** 落点真的分得开：一个用户写下的任务，另一个用户列不出来。 */
  it('两个用户各写各的，互相看不见', async () => {
    const ctx = await home();
    const task = {
      taskId: 'daily',
      name: '每日汇总',
      enabled: false,
      prompt: '汇总昨天的进展',
      approvedMode: 'read-only',
      timeZone: 'UTC',
      graceSeconds: 300,
      effectiveRange: { fromDate: null, untilDate: null },
      trigger: { kind: 'once', atEpochMs: 1_788_224_400_000 },
    } as const;

    await automationStoreFor(ctx, 'alice').writeTask(task);

    expect(await automationStoreFor(ctx, 'bob').listTasks()).toEqual([]);
    expect((await automationStoreFor(ctx, 'alice').listTasks()).map((one) => one.taskId)).toEqual([
      'daily',
    ]);
  });
});

describe('后台服务在不在：任何岔子都不许翻成"在跑"', () => {
  it('没有提供方时报"本进程没有"，而不是"停了"也不是"在跑"', async () => {
    expect((await resolveSchedulerStatus(undefined)).state).toBe('unavailable');
  });

  it('探针答得上来就如实转述，一个字不改写', async () => {
    const said: AutomationSchedulerStatus = { state: 'running', detail: '后台服务运行正常。' };

    expect(await resolveSchedulerStatus(() => said)).toBe(said);
  });

  it('探针抛错落在 unhealthy——不是 stopped，真相是不知道', async () => {
    const status = await resolveSchedulerStatus(() => {
      throw new Error('探针炸了');
    });

    expect(status).toBe(SCHEDULER_SILENT);
    expect(status.state).toBe('unhealthy');
  });
});

describe('系统时区与「应用最后一次运行到什么时候」', () => {
  it('时区读得回一个 Intl 认得的名字', () => {
    const name = automationTimeZone();

    // 判据是"它真的能用来解释时刻"，不是它等于某个字面量——后者在两台机器上是两个答案。
    expect(() => Intl.DateTimeFormat('en-US', { timeZone: name })).not.toThrow();
  });

  /**
   * **"不知道"不许被翻成"零次"。** 数据根上一份心跳都没有时这个读数必须缺席——
   * 给一个 0 的意思是"一次都没错过"，那是一句凭空的好消息。
   */
  it('盘上没有心跳记录时，读数缺席而不是 0', async () => {
    const ctx = await home();

    expect(captureAutomationDowntime(ctx.home)()).toBeUndefined();
  });
});
