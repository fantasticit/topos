/**
 * 「应用未运行期间错过了几次」——**推导出来的，不是记下来的**。
 *
 * 用例守三件事，每一件对着 design §6 的一条：
 *
 *  1. **推导**：空白区间是 `(应用最后一次活着, 现在]`，区间里本该触发几次由既有的
 *     `schedule.ts` 数出来，本模块不另写一份日期算术。
 *  2. **差集**（§6.3，本块最容易写错的一处）：`beatEpochMs` 是最后一拍不是最后一次
 *     调度，两者最多差一个心跳间隔——那段里可能有一次触发**真的跑完了**、只是没来得及
 *     写心跳。直接报数会把一次成功的运行报成"错过"。
 *  3. **一个字节都不写**（§6.1）：停机期间没有任何进程能写记录，重启后补写等于在只追加
 *     的审计流里追认一段自己没经历过的历史。推导前后 `EventStore` 的 `lastSeq` 必须相等。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import {
  MAX_MISSED_WINDOWS,
  deriveMissedRuns,
  idempotencyKeyOf,
  type AutomationRunRecord,
  type AutomationTask,
} from '@/index.js';
import { createAutomationStore } from '@/node/store.js';
import { automationRunsDirSegments } from '@/node/user-data.js';

const USER = 'local';
const HOST_TZ = 'UTC';

/** 2026-09-01 09:00 Asia/Shanghai（= 01:00Z）。 */
const SEP1_0900 = 1_788_224_400_000;
const SEP2_0900 = SEP1_0900 + 86_400_000;
const SEP3_0900 = SEP2_0900 + 86_400_000;

const MINUTE = 60_000;
const HOUR = 3_600_000;

/**
 * 「最后一拍」落在 09:00 那次触发**之前**三秒。
 *
 * 这就是 §6.3 说的那个现场：心跳每 5 秒一拍，触发跑完了、下一拍还没写下去，进程就没了。
 */
const BEAT_BEFORE_SEP1 = SEP1_0900 - 3_000;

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

/** 每 5 分钟一次，相位锚在 09:00 上。用来造"窗口多到要截断"的现场。 */
const EVERY_FIVE: AutomationTask = {
  ...DAILY,
  taskId: 'every-five',
  trigger: { kind: 'interval', every: 5, unit: 'minutes', anchorEpochMs: SEP1_0900 },
};

interface Fixture {
  readonly store: ReturnType<typeof createAutomationStore>;
  /** 记一条"这个窗口已经处置过"的运行记录，模拟停机之前真的跑完的那一次。 */
  markRan(task: AutomationTask, windowStartEpochMs: number): Promise<void>;
  /** 这条任务留下过几条记录（走 `EventStore.lastSeq`）。 */
  countRuns(taskId: string): Promise<number>;
}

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

async function fixture(): Promise<Fixture> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-missed-'));
  const process_ = createProcessContext({ home: dir, homedir: dir });
  opened.push({ ctx: process_, dir });
  const store = createAutomationStore({
    docs: process_.docs,
    runs: process_.storage.createEventStore<AutomationRunRecord>(
      path.join(process_.home, ...automationRunsDirSegments(USER)),
    ),
    userId: USER,
    now: () => SEP1_0900,
    defaultTimeZone: HOST_TZ,
  });
  return {
    store,
    markRan: async (task, windowStartEpochMs) => {
      await store.appendRun({
        task,
        windowKey: idempotencyKeyOf(task.taskId, windowStartEpochMs),
        status: 'succeeded',
      });
    },
    countRuns: (taskId) => store.countRuns(taskId),
  };
}

describe('推导：空白区间里本该触发几次', () => {
  it('停机跨过三个 09:00，报的就是三次，且"最近一次"是最后那个', async () => {
    const f = await fixture();

    const missed = await deriveMissedRuns({
      task: DAILY,
      lastAliveEpochMs: SEP1_0900 - HOUR,
      nowEpochMs: SEP3_0900 + HOUR,
      runs: f.store,
    });

    expect(missed?.count).toBe(3);
    expect(missed?.latestEpochMs).toBe(SEP3_0900);
    expect(missed?.sinceEpochMs).toBe(SEP1_0900 - HOUR);
  });

  it('空白区间里一个窗口都没有：报零，不是缺席', async () => {
    const f = await fixture();

    const missed = await deriveMissedRuns({
      task: DAILY,
      lastAliveEpochMs: SEP1_0900 + HOUR,
      nowEpochMs: SEP1_0900 + 2 * HOUR,
      runs: f.store,
    });

    expect(missed?.count).toBe(0);
    expect(missed?.latestEpochMs).toBeUndefined();
  });

  it('还在宽限窗里的那个窗口不算错过——它马上就会被执行', async () => {
    const f = await fixture();

    const missed = await deriveMissedRuns({
      task: DAILY,
      lastAliveEpochMs: BEAT_BEFORE_SEP1,
      // 宽限窗 300 秒，这里只过去了 2 分钟。
      nowEpochMs: SEP1_0900 + 2 * MINUTE,
      runs: f.store,
    });

    expect(missed?.count).toBe(0);
  });

  it('停用的任务不推导：它本来就不会跑，报一个错过次数是凭空扣一顶帽子', async () => {
    const f = await fixture();

    const missed = await deriveMissedRuns({
      task: { ...DAILY, enabled: false },
      lastAliveEpochMs: SEP1_0900 - HOUR,
      nowEpochMs: SEP3_0900 + HOUR,
      runs: f.store,
    });

    expect(missed).toBeUndefined();
  });

  /*
   * **这一条与上面那条「报零，不是缺席」是一对，要一起读。**
   *
   * 两处的入参差别只有一处：那边空白区间是真的（起点在终点之前）、只是里面没有窗口，
   * 于是"一次都没错过"是一句我们答得出的话；这边起点落在终点之后，空白区间本身不成立
   * ——倒着数是编，报零同样是编（零说的是"这段空白里一次都没错过"，而这段空白不存在）。
   * 成因还可能是那份心跳来自另一台机器，那台机器上错过几次我们更无从知道。
   *
   * 判据落在**答得出 / 答不出**这一层，不落在数字上：报零与缺席在今天的界面上画出来
   * 是同一片空白，因此只断言"那一格没有数字"才分得开这两种处境。
   */
  it('"最后一次活着"落在未来（时钟被调过）：缺席，不是零次', async () => {
    const f = await fixture();

    for (const lastAliveEpochMs of [SEP1_0900, SEP1_0900 + MINUTE, SEP3_0900]) {
      const missed = await deriveMissedRuns({
        task: DAILY,
        lastAliveEpochMs,
        nowEpochMs: SEP1_0900,
        runs: f.store,
      });

      expect(missed).toBeUndefined();
    }
  });

  it('答得出的那一档仍然答得出：真的有一段空白、里面没有窗口时，报的是零而不是缺席', async () => {
    const f = await fixture();

    const missed = await deriveMissedRuns({
      task: DAILY,
      lastAliveEpochMs: SEP1_0900 + HOUR,
      nowEpochMs: SEP1_0900 + 2 * HOUR,
      runs: f.store,
    });

    expect(missed).not.toBeUndefined();
    expect(missed?.count).toBe(0);
  });

  it('窗口多到数不完时如实说被截断了，而不是安静地少报', async () => {
    const f = await fixture();

    const missed = await deriveMissedRuns({
      task: EVERY_FIVE,
      lastAliveEpochMs: SEP1_0900,
      // 十小时 = 120 个五分钟窗口，远超过枚举上限。
      nowEpochMs: SEP1_0900 + 10 * HOUR,
      runs: f.store,
    });

    expect(missed?.truncated).toBe(true);
    expect(missed?.count).toBeGreaterThanOrEqual(MAX_MISSED_WINDOWS);
  });
});

describe('差集：跑过但没来得及写心跳的那一次，不许报成错过', () => {
  /*
   * 这一条是本块的要害。`beatEpochMs` 是最后一拍、不是最后一次调度，两者最多差一个
   * 心跳间隔；那段里的一次触发可能真的跑完了。不取差集就会把一次**成功的运行**报成
   * "错过"——而那正是本轮要修的那类错的镜像版本。
   */
  it('空白区间里唯一那个窗口已经有运行记录：报零', async () => {
    const f = await fixture();
    await f.markRan(DAILY, SEP1_0900);

    const missed = await deriveMissedRuns({
      task: DAILY,
      lastAliveEpochMs: BEAT_BEFORE_SEP1,
      nowEpochMs: SEP1_0900 + 6 * HOUR,
      runs: f.store,
    });

    expect(missed?.count).toBe(0);
    expect(missed?.latestEpochMs).toBeUndefined();
  });

  it('两个窗口里跑过一个：只报没跑过的那个，"最近一次"也跟着是它', async () => {
    const f = await fixture();
    await f.markRan(DAILY, SEP1_0900);

    const missed = await deriveMissedRuns({
      task: DAILY,
      lastAliveEpochMs: BEAT_BEFORE_SEP1,
      nowEpochMs: SEP2_0900 + HOUR,
      runs: f.store,
    });

    expect(missed?.count).toBe(1);
    expect(missed?.latestEpochMs).toBe(SEP2_0900);
  });

  it('"已跳过"同样占位：它已经被处置过，不该在重启后再报一遍', async () => {
    const f = await fixture();
    await f.store.appendRun({
      task: DAILY,
      windowKey: idempotencyKeyOf(DAILY.taskId, SEP1_0900),
      status: 'skipped',
    });

    const missed = await deriveMissedRuns({
      task: DAILY,
      lastAliveEpochMs: BEAT_BEFORE_SEP1,
      nowEpochMs: SEP1_0900 + 6 * HOUR,
      runs: f.store,
    });

    expect(missed?.count).toBe(0);
  });

  it('别的任务的运行记录不算数：差集按任务分开取', async () => {
    const f = await fixture();
    await f.markRan({ ...DAILY, taskId: 'someone-else' }, SEP1_0900);

    const missed = await deriveMissedRuns({
      task: DAILY,
      lastAliveEpochMs: BEAT_BEFORE_SEP1,
      nowEpochMs: SEP1_0900 + 6 * HOUR,
      runs: f.store,
    });

    expect(missed?.count).toBe(1);
  });
});

describe('推导不写记录：只追加的审计流里不许追认没经历过的历史', () => {
  it('推导前后 EventStore 的 lastSeq 一个都没动', async () => {
    const f = await fixture();
    await f.markRan(DAILY, SEP1_0900);
    const before = await f.countRuns(DAILY.taskId);

    const missed = await deriveMissedRuns({
      task: DAILY,
      lastAliveEpochMs: SEP1_0900 - HOUR,
      nowEpochMs: SEP3_0900 + HOUR,
      runs: f.store,
    });

    // 真的数出了东西才谈得上"没写"——否则这条用例在一个空转的实现上也会绿。
    expect(missed?.count).toBeGreaterThan(0);
    expect(await f.countRuns(DAILY.taskId)).toBe(before);
  });

  it('一条从没跑过的任务，推导之后它的运行记录仍然是零条', async () => {
    const f = await fixture();

    const missed = await deriveMissedRuns({
      task: DAILY,
      lastAliveEpochMs: SEP1_0900 - HOUR,
      nowEpochMs: SEP3_0900 + HOUR,
      runs: f.store,
    });

    expect(missed?.count).toBe(3);
    expect(await f.countRuns(DAILY.taskId)).toBe(0);
  });
});
