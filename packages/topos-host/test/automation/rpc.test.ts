/**
 * 自动化任务的控制面：`automation.*`。
 *
 * 这一层只做存储层与调度层刻意不做的三件事：把两者接起来、**替界面算出「下一次
 * 什么时候」**（界面没有时区也没有游标，算不出）、以及**说清今天到底有没有东西会真的
 * 执行这些任务**。用例按这三件事组织，另外守一条：
 *
 * **每一条 `automation.*` 的回执都必须带着「后台服务在不在」。** 少任何一条，界面就
 * 有一条路径能画出一屏"任务已保存"而不说它不会跑——本轮最容易造出的那个谎言。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import {
  AUTOMATION_METHODS,
  runAutomation,
  type AutomationRpcContext,
  type AutomationTaskRow,
} from '@/automation-rpc.js';
import {
  automationRunsDirSegments,
  automationTaskDirSegments,
  createAutomationStore,
} from '@/automation/store.js';
import type { AutomationRunRecord, AutomationTask } from '@/automation/types.js';
import {
  hostAutomationTimeZone,
  provideAutomationScheduler,
  type AutomationSchedulerProbe,
} from '@/automation/wiring.js';
import { dispatchControl } from '@/control.js';
import { isHostError } from '@/errors.js';

import { withHost } from '../support.js';

const USER = 'local';
/** 组合根注入的缺省时区。用例里**钉死**，免得同一份用例在两台机器上是两个含义。 */
const HOST_TZ = 'UTC';

/** 2026-09-01 09:00 Asia/Shanghai（= 01:00Z）。 */
const SEP1_0900_SH = 1_788_224_400_000;
/** 2026-09-01 07:30 Asia/Shanghai：当天那个窗口**还没到**。 */
const SEP1_0730_SH = 1_788_219_000_000;
/** 2026-09-02 09:00 Asia/Shanghai：下一个窗口。 */
const SEP2_0900_SH = 1_788_310_800_000;

const DAILY: AutomationTask = {
  taskId: 'daily-report',
  name: '每日晨报',
  enabled: true,
  workspaceId: 'ws-1',
  prompt: '汇总昨天的进展。',
  approvedMode: 'workspace-write',
  timeZone: 'Asia/Shanghai',
  graceSeconds: 300,
  effectiveRange: { fromDate: null, untilDate: null },
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
};

interface Fixture {
  readonly ctx: AutomationRpcContext;
  /** 换一个探针再造一份上下文：验"有后台服务时如实转述"用它。 */
  withProbe(probe: AutomationSchedulerProbe | undefined): AutomationRpcContext;
  /** 手工往任务目录里放一份文件——**模拟的就是用户拿编辑器写的那一下**。 */
  seed(name: string, contents: string): Promise<void>;
  setNow(at: number): void;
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
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-rpc-'));
  const process_ = createProcessContext({ home: dir, homedir: dir });
  opened.push({ ctx: process_, dir });
  let clock = SEP1_0730_SH;
  const store = createAutomationStore({
    docs: process_.docs,
    runs: process_.storage.createEventStore<AutomationRunRecord>(
      path.join(process_.home, ...automationRunsDirSegments(USER)),
    ),
    userId: USER,
    now: () => clock,
    defaultTimeZone: HOST_TZ,
  });
  const taskDir = path.join(process_.home, ...automationTaskDirSegments(USER));
  /*
   * **导出那一对装一个替身**：桌面宿主上它是装着的（`handleAutomation` 里接的），
   * 而这一层的用例判的是"每一条方法都答得上话"——缺省不装那一档另有一条用例守着。
   */
  const diagnostics = {
    export: async () => ({
      path: path.join(dir, 'diagnostics', 'automation-x.json'),
      taskCount: 0,
      runCount: 0,
    }),
    reveal: async () => ({ path: path.join(dir, 'diagnostics') }),
  };
  const withProbe = (probe: AutomationSchedulerProbe | undefined): AutomationRpcContext => ({
    store,
    now: () => clock,
    diagnostics,
    ...(probe === undefined ? {} : { scheduler: probe }),
  });
  return {
    ctx: withProbe(undefined),
    withProbe,
    seed: async (name, contents) => {
      await mkdir(taskDir, { recursive: true });
      await writeFile(path.join(taskDir, name), contents, 'utf8');
    },
    setNow: (at) => {
      clock = at;
    },
  };
}

/** 抛出来的到底是哪一类错。**断码不断文案。** */
async function codeOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return isHostError(error) ? error.code : `非宿主错误：${String(error)}`;
  }
  return '没有抛错';
}

const asRecord = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;

const rowsOf = (result: unknown): readonly AutomationTaskRow[] =>
  asRecord(result).tasks as readonly AutomationTaskRow[];

const rowOf = (result: unknown): AutomationTaskRow => asRecord(result).task as AutomationTaskRow;

const schedulerOf = (result: unknown): Record<string, unknown> =>
  asRecord(asRecord(result).scheduler);

const save = (ctx: AutomationRpcContext, task: unknown): Promise<unknown> =>
  runAutomation(ctx, 'automation.save', { task });

describe('automation.* 的五条方法', () => {
  it('空目录列出来是空表，不是一条错', async () => {
    const f = await fixture();

    expect(rowsOf(await runAutomation(f.ctx, 'automation.list', {}))).toEqual([]);
  });

  it('存进去、读回来、删掉：三条路径看到的是同一条任务', async () => {
    const f = await fixture();

    await save(f.ctx, DAILY);
    const listed = rowsOf(await runAutomation(f.ctx, 'automation.list', {}));
    const read = rowOf(await runAutomation(f.ctx, 'automation.read', { taskId: DAILY.taskId }));

    expect(listed).toHaveLength(1);
    expect(listed[0]?.task).toEqual(read.task);
    expect(read.task.prompt).toBe(DAILY.prompt);

    const removed = asRecord(
      await runAutomation(f.ctx, 'automation.delete', { taskId: DAILY.taskId }),
    );
    expect(removed.deleted).toBe(true);
    expect(rowsOf(await runAutomation(f.ctx, 'automation.list', {}))).toEqual([]);
  });

  it('删一条本来就不存在的：报"没删到"，不报错', async () => {
    const f = await fixture();

    const removed = asRecord(await runAutomation(f.ctx, 'automation.delete', { taskId: 'nobody' }));

    expect(removed.deleted).toBe(false);
  });

  it('读一条不存在的：抛一条说得清的失败，不是静默的 null', async () => {
    const f = await fixture();

    expect(await codeOf(() => runAutomation(f.ctx, 'automation.read', { taskId: 'nobody' }))).toBe(
      'AUTOMATION_TASK_NOT_FOUND',
    );
  });

  /**
   * **没装导出那一对时，说得出为什么没有。**
   *
   * 命令行那个组合根就走这一档：那个进程里根本没有「设置 → 诊断」这一页。缺省不接、
   * 不接的结果是一句说得清的降级——与 `preview.seam` 同一个路子，而不是一个含糊的失败。
   */
  it('缺省不接导出那一对时，报的是一句指得出下一步的话', async () => {
    const f = await fixture();
    const bare: AutomationRpcContext = { store: f.ctx.store, now: f.ctx.now };

    expect(await codeOf(() => runAutomation(bare, 'automation.export', {}))).toBe(
      'AUTOMATION_DIAGNOSTICS_UNAVAILABLE',
    );
    expect(await codeOf(() => runAutomation(bare, 'automation.reveal-export', {}))).toBe(
      'AUTOMATION_DIAGNOSTICS_UNAVAILABLE',
    );
  });

  it('未知的 automation.* 方法当场拒，不落到某一条上', async () => {
    const f = await fixture();

    expect(await codeOf(() => runAutomation(f.ctx, 'automation.nope', {}))).toBe('UNKNOWN_METHOD');
  });

  it('在册的每一条都对得上实现，没有一条落在 UNKNOWN_METHOD 上', async () => {
    const f = await fixture();

    for (const method of AUTOMATION_METHODS) {
      const params = method === 'automation.save' ? { task: DAILY } : { taskId: DAILY.taskId };
      expect(await codeOf(() => runAutomation(f.ctx, method, params))).not.toBe('UNKNOWN_METHOD');
    }
  });
});

describe('下一次什么时候：只有宿主算得出', () => {
  it('每天 09:00（Asia/Shanghai）的任务，报的是该时区下一个 09:00 的绝对时刻', async () => {
    const f = await fixture();

    const row = rowOf(await save(f.ctx, DAILY));

    expect(row.nextRun).toEqual({ state: 'scheduled', atEpochMs: SEP1_0900_SH });
  });

  it('时刻用的是任务自己的时区，不是宿主的：窗口刚过就报下一天那个', async () => {
    const f = await fixture();
    await save(f.ctx, DAILY);
    f.setNow(SEP1_0900_SH);

    const [row] = rowsOf(await runAutomation(f.ctx, 'automation.list', {}));

    expect(row?.nextRun).toEqual({ state: 'scheduled', atEpochMs: SEP2_0900_SH });
  });

  it('停用的任务不报下一次——它不会跑，报一个时刻就是一句假话', async () => {
    const f = await fixture();

    const row = rowOf(await save(f.ctx, { ...DAILY, enabled: false }));

    expect(row.nextRun).toEqual({ state: 'disabled' });
  });

  it('单次任务的时刻已经过去：报"不会再有"，与"停用"分得开', async () => {
    const f = await fixture();
    await save(f.ctx, {
      ...DAILY,
      taskId: 'one-shot',
      trigger: { kind: 'once', atEpochMs: SEP1_0730_SH },
    });
    f.setNow(SEP2_0900_SH);

    const [row] = rowsOf(await runAutomation(f.ctx, 'automation.list', {}));

    expect(row?.nextRun).toEqual({ state: 'exhausted' });
  });

  it('生效区间已经过完的任务同样是"不会再有"', async () => {
    const f = await fixture();

    const row = rowOf(
      await save(f.ctx, {
        ...DAILY,
        taskId: 'expired',
        effectiveRange: { fromDate: null, untilDate: '2026-08-31' },
      }),
    );

    expect(row.nextRun).toEqual({ state: 'exhausted' });
  });
});

describe('校验：不再写一份，只把存储层抛的翻成一条说得清的失败', () => {
  it('「完全访问」这一档存不进去，且盘上一条都不留', async () => {
    const f = await fixture();

    expect(await codeOf(() => save(f.ctx, { ...DAILY, approvedMode: 'danger-full-access' }))).toBe(
      'AUTOMATION_TASK_INVALID',
    );
    expect(rowsOf(await runAutomation(f.ctx, 'automation.list', {}))).toEqual([]);
  });

  it('未知触发形态存不进去', async () => {
    const f = await fixture();

    expect(
      await codeOf(() => save(f.ctx, { ...DAILY, trigger: { kind: 'cron', expr: '* * * * *' } })),
    ).toBe('AUTOMATION_TASK_INVALID');
  });

  it('时区名拼错存不进去', async () => {
    const f = await fixture();

    expect(await codeOf(() => save(f.ctx, { ...DAILY, timeZone: 'Asia/Shangahi' }))).toBe(
      'AUTOMATION_TASK_INVALID',
    );
  });

  it('保存失败走的是"参数不对"那一档，界面据此把错摆回表单而不是当成宿主故障', async () => {
    const f = await fixture();

    try {
      await save(f.ctx, { ...DAILY, approvedMode: 'danger-full-access' });
      expect.unreachable('这一条本该抛错');
    } catch (error) {
      expect(isHostError(error) && error.rpcCode).toBe(-32602);
      expect(isHostError(error) && error.message.length > 0).toBe(true);
    }
  });

  it('手工改坏的任务文档：列举当场报错，不装作那条任务不存在', async () => {
    const f = await fixture();
    await f.seed('broken.json', '{ 这不是 JSON');

    expect(await codeOf(() => runAutomation(f.ctx, 'automation.list', {}))).toBe(
      'AUTOMATION_TASK_CORRUPT',
    );
  });
});

describe('后台服务在不在：今天的诚实答案是不在', () => {
  it('没有提供方时报"当前版本没有"，而不是"停了"也不是"在跑"', async () => {
    const f = await fixture();

    expect(schedulerOf(await runAutomation(f.ctx, 'automation.list', {})).state).toBe(
      'unavailable',
    );
  });

  it('每一条 automation.* 的回执都带着它', async () => {
    const f = await fixture();
    await save(f.ctx, DAILY);

    for (const method of AUTOMATION_METHODS) {
      const params = method === 'automation.save' ? { task: DAILY } : { taskId: DAILY.taskId };
      expect(schedulerOf(await runAutomation(f.ctx, method, params)).state).toBe('unavailable');
    }
  });

  it('有提供方时原样转述它说的那一档——协议不用改，接上就是', async () => {
    const f = await fixture();
    const ctx = f.withProbe(() => ({ state: 'running', detail: '后台服务运行正常。' }));

    expect(schedulerOf(await runAutomation(ctx, 'automation.list', {})).state).toBe('running');
  });

  it('提供方答不上来时报"未响应"，绝不冒充"在跑"', async () => {
    const f = await fixture();
    const ctx = f.withProbe(() => {
      throw new Error('探针自己炸了');
    });

    expect(schedulerOf(await runAutomation(ctx, 'automation.list', {})).state).toBe('unhealthy');
  });

  it('每一档都带着一句可以直接摆给用户看的说明', async () => {
    const f = await fixture();

    const scheduler = schedulerOf(await runAutomation(f.ctx, 'automation.list', {}));

    expect(typeof scheduler.detail === 'string' && scheduler.detail.length > 0).toBe(true);
  });
});

describe('运行记录：今天恒为空，且空得说得出原因', () => {
  it('从没跑过的任务列出来是空表', async () => {
    const f = await fixture();
    await save(f.ctx, DAILY);

    const result = asRecord(
      await runAutomation(f.ctx, 'automation.runs', { taskId: DAILY.taskId }),
    );

    expect(result.runs).toEqual([]);
  });

  /*
   * **不区分"从没跑过"与"跑过但记录被清了"**，判断与理由写在
   * `automation-rpc.ts` 的文件头。这条用例守的是"不许有人偷偷补一个凭空猜出来的标志"。
   */
  it('空表旁边给的是"后台服务在不在"，不是一个猜出来的"从没跑过"标志', async () => {
    const f = await fixture();
    await save(f.ctx, DAILY);

    const result = asRecord(
      await runAutomation(f.ctx, 'automation.runs', { taskId: DAILY.taskId }),
    );

    expect(schedulerOf(result).state).toBe('unavailable');
    expect(Object.keys(result).sort()).toEqual(['runs', 'scheduler', 'taskId']);
  });

  it('任务删掉之后运行记录仍取得到：那是审计，不是配置的镜子', async () => {
    const f = await fixture();
    await save(f.ctx, DAILY);
    await runAutomation(f.ctx, 'automation.delete', { taskId: DAILY.taskId });

    const result = asRecord(
      await runAutomation(f.ctx, 'automation.runs', { taskId: DAILY.taskId }),
    );

    expect(result.runs).toEqual([]);
  });
});

describe('装配：宿主定时区，控制面接得上', () => {
  it('宿主定的缺省时区是一个 Intl 认得的名字', () => {
    expect(() =>
      Intl.DateTimeFormat('en-US', { timeZone: hostAutomationTimeZone() }),
    ).not.toThrow();
  });

  it('走真宿主的控制面：五条方法接上了，且如实说没有后台服务', async () => {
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
