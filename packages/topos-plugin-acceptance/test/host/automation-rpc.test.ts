import { writeFile } from 'node:fs/promises';

import { daemonHeartbeatPath, serializeHeartbeat } from '@topos/core/health';
import type { AutomationTask } from '@topos/plugin-automation';
import { automationTimeZone, captureAutomationDowntime } from '@topos/plugin-automation/node';
import { automationControl, type AutomationTaskRow } from '@topos/plugin-automation/node/control';
import {
  provideAutomationDowntime,
  provideAutomationScheduler,
} from '@topos/plugin-automation/node/host-state';
import { describe, expect, it } from 'vitest';

import type { ToposHost } from '@/host.js';
import { createPluginPlatformContext } from '@/plugin-platform-context.js';

import { withHost } from '@host-test/support.js';

/** 2026-09-01 07:30 Asia/Shanghai：当天那个窗口**还没到**。 */
const SEP1_0730_SH = 1_788_219_000_000;
/** 2026-09-03 09:00 Asia/Shanghai。 */
const SEP3_0900_SH = 1_788_397_200_000;
const HOUR = 3_600_000;

async function dispatchControl(
  host: ToposHost,
  request: {
    readonly jsonrpc?: string;
    readonly id?: unknown;
    readonly method: string;
    readonly params?: Record<string, unknown>;
  },
): Promise<{ readonly result: unknown }> {
  return {
    result: await automationControl.handle(
      createPluginPlatformContext(host),
      request.method,
      request.params ?? {},
    ),
  };
}

const DAILY: AutomationTask = {
  taskId: 'daily-report',
  name: '每日晨报',
  enabled: true,
  workspaceId: 'ws-1',
  prompt: '汇总昨天的进展。',
  approvedMode: 'workspace-write',
  networkRead: false,
  timeZone: 'Asia/Shanghai',
  graceSeconds: 300,
  effectiveRange: { fromDate: null, untilDate: null },
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
};

const asRecord = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;

const rowsOf = (result: unknown): readonly AutomationTaskRow[] =>
  asRecord(result).tasks as readonly AutomationTaskRow[];

const rowOf = (result: unknown): AutomationTaskRow => asRecord(result).task as AutomationTaskRow;

const schedulerOf = (result: unknown): Record<string, unknown> =>
  asRecord(asRecord(result).scheduler);

describe('装配：标准插件 control 上下文接得上', () => {
  it('宿主定的缺省时区是一个 Intl 认得的名字', () => {
    expect(() => Intl.DateTimeFormat('en-US', { timeZone: automationTimeZone() })).not.toThrow();
  });

  it('走标准插件 control：数据方法接上了，且如实说没有后台服务', async () => {
    await withHost(async (host) => {
      const listed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'automation.list',
        params: {},
      });

      expect('result' in listed).toBe(true);
      expect(schedulerOf(asRecord(listed).result).state).toBe('unavailable');
      expect(rowsOf(asRecord(listed).result)).toEqual([]);
    });
  });

  it('装上一个后台服务提供方之后，同一条方法说的就变了', async () => {
    await withHost(async (host) => {
      const revoke = provideAutomationScheduler(host, () => ({
        state: 'stopped',
        detail: '后台服务当前未运行。',
      }));
      const stopped = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'automation.list',
        params: {},
      });
      revoke();
      const after = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'automation.list',
        params: {},
      });

      expect(schedulerOf(asRecord(stopped).result).state).toBe('stopped');
      expect(schedulerOf(asRecord(after).result).state).toBe('unavailable');
    });
  });

  /*
   * 「应用最后一次运行到什么时候」的答案在心跳文件里（`beatEpochMs`）。
   *
   * **读数在 `captureAutomationDowntime` 被调的那一刻就冻住**，不是等到
   * `automation.list` 才去读盘——后台服务自己起来之后第一件事就是拍一拍
   * （`startHeartbeat` 起来就先写一拍），到那时盘上那份已经是本次运行的了，
   * 上一次运行到哪去了这个问题再也答不出来。
   */
  const seedHeartbeat = (home: string, beatEpochMs: number): Promise<void> =>
    writeFile(
      daemonHeartbeatPath(home),
      serializeHeartbeat({
        version: 1,
        pid: process.pid,
        startedEpochMs: beatEpochMs - HOUR,
        beatEpochMs,
        supervision: 'on-demand',
        beatIntervalMs: 5_000,
        // 上一次运行**没有正常收场**留下的那一份。正常收场留下的是 `closed`，
        // 起点同样取 `beatEpochMs`——这一格对本组用例不构成区别。
        lifecycle: 'running',
      }),
      'utf8',
    );

  it('心跳文件里的最后一拍就是空白区间的起点', async () => {
    await withHost(async (host) => {
      await seedHeartbeat(host.process.home, SEP1_0730_SH);

      expect(captureAutomationDowntime(host.process.home)()).toEqual({
        lastAliveEpochMs: SEP1_0730_SH,
      });
    });
  });

  /*
   * **本次运行盖掉那份心跳之后，读数不许跟着变。** 后台服务起来就先拍一拍，现读现算
   * 拿到的永远是"刚刚"，于是错过次数恒为 0——一句每次都说得出口、每次都是假的好消息。
   */
  it('捕获之后心跳被本次运行盖掉，读数仍是上一次那个时刻', async () => {
    await withHost(async (host) => {
      await seedHeartbeat(host.process.home, SEP1_0730_SH);
      const probe = captureAutomationDowntime(host.process.home);
      await seedHeartbeat(host.process.home, SEP3_0900_SH);

      expect(probe()).toEqual({ lastAliveEpochMs: SEP1_0730_SH });
    });
  });

  it('没有心跳文件时读数缺席——那时"最后一次活着"是真的不知道', async () => {
    await withHost(async (host) => {
      await Promise.resolve();

      expect(captureAutomationDowntime(host.process.home)()).toBeUndefined();
    });
  });

  it('装上读数之后，走真宿主的 automation.list 带出错过次数', async () => {
    await withHost(async (host) => {
      /*
       * 这一条走的是产线那份上下文（`handleAutomation` 里的 `now: Date.now`），
       * 因此时刻**相对真实墙钟**取，不用钉死的常量——钉死的那种会在日历翻过去之后
       * 变成一条与被测的事情毫无关系的红。
       */
      const missedAt = Date.now() - 2 * HOUR;
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'automation.save',
        params: { task: { ...DAILY, trigger: { kind: 'once', atEpochMs: missedAt } } },
      });
      const revoke = provideAutomationDowntime(host, () => ({
        lastAliveEpochMs: missedAt - HOUR,
      }));
      const listed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'automation.list',
        params: {},
      });
      revoke();
      const after = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: 'automation.list',
        params: {},
      });

      const [row] = rowsOf(asRecord(listed).result);
      expect(row?.missedRuns?.count).toBe(1);
      expect(row?.missedRuns?.latestEpochMs).toBe(missedAt);
      const [gone] = rowsOf(asRecord(after).result);
      expect(gone === undefined ? 'no-row' : 'missedRuns' in gone).toBe(false);
    });
  });

  it('走真宿主存一条：落在用户目录之下，读得回来', async () => {
    await withHost(async (host) => {
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'automation.save',
        params: { task: DAILY },
      });
      const read = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'automation.read',
        params: { taskId: DAILY.taskId },
      });

      expect(rowOf(asRecord(read).result).task.name).toBe(DAILY.name);
    });
  });
});
