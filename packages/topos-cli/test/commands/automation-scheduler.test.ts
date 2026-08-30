/**
 * **命令行这一侧的调度器探针**（`topos-plugin-automation` design §4）。
 *
 * 判定本身不在这里守——那住在 `@topos/core/health`（三档）与
 * `@topos/plugin-automation` 的 `node/health.ts`（三档翻四档），各自有各自的用例。
 * 这份文件只守本模块真正决定的那一件事：**交出去的是一个每次现问的闭包，不是装配
 * 那一刻取到的一份读数。**
 *
 * ## 为什么那一格值得单独一份用例
 *
 * 那段论证此前**零覆盖**（交接单 §4.3 I18 的命令行那一半）：工具贡献在装配那一刻
 * 就求值了，而后台服务可能在这次会话开着的过程中起来或退出。当场取一份的后果很具体
 * ——一个开着会话、中途启动了后台服务的用户，此后每一条回执都告诉他"未在运行"，
 * 而那是一句每次都说得出口、且已经不成立的坏消息；反过来更贵：服务在会话中途退出，
 * 回执却一直说"运行正常"，于是他以为自己刚建的那条任务到点会执行。
 *
 * 变异形态就是把 `automationSchedulerProbeFor` 写成"先取一份、闭包里返回它"——
 * 编译过、跑得动、单看任何一次调用都对。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { serializeHeartbeat } from '@topos/core/health';
import type { AutomationSchedulerProbe } from '@topos/plugin-automation/node';

import { daemonRecordPathsOf } from '@/commands/daemon-records.js';
import {
  automationSchedulerProbeFor,
  automationSchedulerStatusFor,
} from '@/commands/automation-scheduler.js';

const NOW = 1_700_000_000_000;
const PID = 4242;

/**
 * 问一次，取那一档。
 *
 * **要 `await`**：`AutomationSchedulerProbe` 的返回类型是「读数**或**读数的 promise」
 * ——本模块这一路是同步的（读的是个几百字节的小文件），但桌面宿主那一路不是，而闭包
 * 交出去之后由公共类型说话。用例照着公共类型问，才是它真正被调用的样子。
 */
const stateOf = async (answer: ReturnType<AutomationSchedulerProbe>): Promise<string> =>
  (await answer).state;

const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-scheduler-'));
  temporary.push(made);
  return made;
}

/** 后台服务好好跑着的那一份心跳，字段照 `HeartbeatRecord` 全给。 */
const runningHeartbeat = (): string =>
  serializeHeartbeat({
    version: 1,
    pid: PID,
    startedEpochMs: NOW - 30_000,
    beatEpochMs: NOW,
    lastScheduledEpochMs: NOW,
    supervision: 'platform',
    beatIntervalMs: 5_000,
    scheduleIntervalMs: 30_000,
    lifecycle: 'running',
  });

const options = { nowEpochMs: NOW, alive: (pid: number) => pid === PID };

describe('探针是每次现问的闭包，不是装配那一刻的一份读数', () => {
  /**
   * **同一个闭包，前后两次问出两个答案。**
   *
   * 断言落在"两次不同"上而不是"第二次等于 running"：后者写死了一档，而这条要守的
   * 性质与是哪一档无关——它守的是**问的时机**。前后各断一次当时那一档，是为了让
   * 失败信息说得出是哪一头没动。
   */
  it('后台服务在会话中途起来，同一个闭包答得出新的那一档', async () => {
    const home = await tempHome();
    const probe = automationSchedulerProbeFor(home, options);

    const before = await stateOf(probe());
    await writeFile(daemonRecordPathsOf(home).heartbeatFile, runningHeartbeat());
    const after = await stateOf(probe());

    expect(before).not.toBe(after);
    expect(after).toBe(automationSchedulerStatusFor(home, options).state);
  });

  /**
   * **反过来那一头同样要守，而且它更贵。**
   *
   * 服务在会话中途退出，回执却一直说"运行正常"——用户据此以为自己刚建的那条任务到点
   * 会执行。只测"起来"那一头的话，一个把读数缓存在第一次调用上的实现照样绿。
   */
  it('后台服务在会话中途没了，同一个闭包不再说它在跑', async () => {
    const home = await tempHome();
    const paths = daemonRecordPathsOf(home);
    await writeFile(paths.heartbeatFile, runningHeartbeat());
    const probe = automationSchedulerProbeFor(home, options);

    const before = await stateOf(probe());
    await rm(paths.heartbeatFile);
    const after = await stateOf(probe());

    expect(before).not.toBe(after);
  });

  /**
   * **它产不出 `unavailable`，而那正是接上它的全部意义。**
   *
   * 那一档的语义是「本进程没装探针」（`wiring.ts` 的 `SCHEDULER_ABSENT`）。命令行
   * 从前走的就是它；装上之后这一路回答的是"这台机器上后台服务在不在跑"。两种极端
   * 输入（什么都没有 / 好好跑着）都不许落回那一档——落回去等于探针白装了，而屏幕上
   * 与从前一模一样。
   */
  it('两种极端输入都不落回「本进程没装探针」那一档', async () => {
    const empty = await tempHome();
    const alive = await tempHome();
    await writeFile(daemonRecordPathsOf(alive).heartbeatFile, runningHeartbeat());

    const states = await Promise.all([
      stateOf(automationSchedulerProbeFor(empty, options)()),
      stateOf(automationSchedulerProbeFor(alive, options)()),
    ]);

    expect(states.filter((one) => one === 'unavailable')).toEqual([]);
  });
});
