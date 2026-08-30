/**
 * **「上一次运行到哪」真的被接起来了**——这一份守的是 Wire，不是实现。
 *
 * 实现那一半在 `missed.test.ts`（差集、不写 EventStore、边界）。本文件验的是另一件
 * 事：`startDaemon()` 里**真的**装了那个读数，而且**装在本次心跳把文件盖掉之前**。
 *
 * ## 为什么这一条必须单独守
 *
 * `captureAutomationDowntime` 与 `provideAutomationDowntime` 落地时是**零生产调用者**
 * ——本仓点名过的那种形态（`orphanJobsOf`：有实现、有用例、有导出，全仓没人调）。
 * 而 `main.ts` 在覆盖率的尺子外（`vitest.config.ts` 明写排除它），漏接一行不会有任何
 * 一处变红。
 *
 * ## 第二条断言比第一条要紧：**它守的是顺序**
 *
 * `startHeartbeat` 起来就先写一拍。把读盘推迟到 `automation.list` 那时候（甚至只是
 * 挪到 `startHeartbeat` 之后一行），读到的永远是"刚刚"——错过次数恒为 0，
 * **一次都报不出来，且沿途不会有任何一处报错**。
 *
 * 所以这里预置一份"上次跑到很久以前"的心跳，然后断言取到的就是那个久远的时刻。
 * 只断言"探针不是 undefined"挡不住挪位置那种改法：挪过去之后探针照样有值，
 * 只是值恒等于本次启动。
 */
import { writeFile } from 'node:fs/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

import * as pluginAdapter from '@/plugin-adapter.js';
import { daemonHeartbeatPath, startDaemon, type DaemonHandle } from '@/main.js';

import { tempHome } from '../support.js';

const running: DaemonHandle[] = [];

afterEach(async () => {
  for (const one of running.splice(0)) {
    await one.stop();
  }
});

/** 一份合法的心跳记录。字段照 `@topos/core/health` 的 `HeartbeatRecord` 逐格给。 */
function heartbeatJson(beatEpochMs: number): string {
  return JSON.stringify({
    version: 1,
    pid: 999_999,
    startedEpochMs: beatEpochMs - 60_000,
    beatEpochMs,
    lastScheduledEpochMs: null,
    supervision: 'on-demand',
    beatIntervalMs: 5_000,
    scheduleIntervalMs: 30_000,
  });
}

function sink() {
  return {
    write: () => true,
  };
}

async function start(home: string): Promise<DaemonHandle> {
  const daemon = await startDaemon({
    target: { home, userId: 'local' },
    argv: [],
    stderr: sink(),
    now: () => Date.now(),
    beatIntervalMs: 600_000,
    scheduleIntervalMs: 600_000,
    scheduleTimer: () => () => {},
  });
  running.push(daemon);
  return daemon;
}

describe('「上一次运行到哪」的 Wire', () => {
  it('取到的是上一次那个时刻，不是本次启动的"刚刚"', async () => {
    const adapter = vi.spyOn(pluginAdapter, 'createHostPluginAdapters');
    const home = await tempHome();
    /*
     * 一小时前。**取一个不可能与本次启动混淆的值**：`startHeartbeat` 写下的第一拍
     * 就在几毫秒之内，两者差着六个数量级，断言因此不需要任何容差。
     */
    const lastAlive = Date.now() - 3_600_000;
    await writeFile(daemonHeartbeatPath(home), heartbeatJson(lastAlive), 'utf8');

    await start(home);
    expect(adapter.mock.calls.at(-1)?.[0].previousAliveEpochMs).toBe(lastAlive);
    adapter.mockRestore();
  });

  it('盘上没有心跳时那一格缺席，而不是 0', async () => {
    const adapter = vi.spyOn(pluginAdapter, 'createHostPluginAdapters');
    /*
     * 缺席与 0 是两句话：0 说"一次都没错过"，那是一句凭空的好消息。
     *
     * **这一档现在是罕见形态。** 从前正常收场会把心跳文件删掉，于是每关一次应用都会
     * 落到这里；现在收场留下 `lifecycle: 'closed'` 的终局记录，走到这里的只剩
     * "第一次运行"与"数据根被清过"——也正是本用例造的那个现场。
     */
    const home = await tempHome();

    await start(home);
    expect(adapter.mock.calls.at(-1)?.[0].previousAliveEpochMs).toBeUndefined();
    adapter.mockRestore();
  });
});
