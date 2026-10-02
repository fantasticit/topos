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
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AUTOMATION_METHODS,
  AUTOMATION_RPC_CODE_OF,
  automationControl,
  runAutomation,
  type AutomationRpcContext,
  type AutomationTaskRow,
} from '@topos/plugin-automation/node/control';
import {
  AUTOMATION_ERROR_CODES,
  AutomationError,
  automationRunsDirSegments,
  automationTaskDirSegments,
  isAutomationError,
  type AutomationErrorCode,
  type AutomationRunRecord,
  type AutomationTask,
} from '@topos/plugin-automation';
import { createAutomationStore } from '@topos/plugin-automation/node';
import {
  captureAutomationDowntime,
  automationTimeZone,
  type AutomationDowntimeProbe,
  type AutomationSchedulerProbe,
  type AutomationStore,
} from '@topos/plugin-automation/node';

import {
  provideAutomationDowntime,
  provideAutomationScheduler,
} from '@topos/plugin-automation/node/host-state';
import { isHostError } from '@/errors.js';
import type { ToposHost } from '@/host.js';
import { createPluginPlatformContext } from '@/plugin-platform-context.js';
import { daemonHeartbeatPath, serializeHeartbeat } from '@topos/core/health';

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
  timeZone: 'Asia/Shanghai',
  graceSeconds: 300,
  effectiveRange: { fromDate: null, untilDate: null },
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
};

interface Fixture {
  readonly ctx: AutomationRpcContext;
  /** 换一个探针再造一份上下文：验"有后台服务时如实转述"用它。 */
  withProbe(probe: AutomationSchedulerProbe | undefined): AutomationRpcContext;
  /** 装一条「应用最后一次运行到什么时候」的读数：验"错过了几次"用它。 */
  withDowntime(
    probe: AutomationDowntimeProbe,
    onError?: (error: unknown) => void,
  ): AutomationRpcContext;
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
  const withProbe = (probe: AutomationSchedulerProbe | undefined): AutomationRpcContext => ({
    store,
    now: () => clock,
    ...(probe === undefined ? {} : { scheduler: probe }),
  });
  return {
    ctx: withProbe(undefined),
    withProbe,
    withDowntime: (downtime, onError) => ({
      store,
      now: () => clock,
      downtime,
      ...(onError === undefined ? {} : { onError }),
    }),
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

/** 抛出来的那一个原样交出去。**没抛就是一条失败**，不是一个 `undefined`。 */
async function caught(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error('这一条本该抛错');
}

const asRecord = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;

const rowsOf = (result: unknown): readonly AutomationTaskRow[] =>
  asRecord(result).tasks as readonly AutomationTaskRow[];

const rowOf = (result: unknown): AutomationTaskRow => asRecord(result).task as AutomationTaskRow;

const schedulerOf = (result: unknown): Record<string, unknown> =>
  asRecord(asRecord(result).scheduler);

const save = (ctx: AutomationRpcContext, task: unknown): Promise<unknown> =>
  runAutomation(ctx, 'automation.save', { task });

describe('automation.* 的控制方法', () => {
  it('手动运行只交给后台执行通道，缺失通道时明确拒绝', async () => {
    const f = await fixture();
    const manualRun = vi.fn(async () => 'manual:daily:1:token');
    await save(f.ctx, DAILY);
    const running = f.withProbe(() => ({ state: 'running', detail: '后台服务运行正常。' }));

    expect(
      await codeOf(() => runAutomation(running, 'automation.run', { taskId: DAILY.taskId })),
    ).toBe('AUTOMATION_MANUAL_RUN_UNAVAILABLE');
    const result = asRecord(
      await runAutomation({ ...running, manualRun }, 'automation.run', { taskId: DAILY.taskId }),
    );
    expect(result.submitted).toBe(true);
    expect(result.windowKey).toBe('manual:daily:1:token');
    expect(manualRun).toHaveBeenCalledWith(DAILY.taskId);
    expect((await f.ctx.store.readTask(DAILY.taskId))?.trigger).toEqual(DAILY.trigger);
    expect(
      await codeOf(() =>
        runAutomation({ ...f.ctx, manualRun }, 'automation.run', { taskId: DAILY.taskId }),
      ),
    ).toBe('AUTOMATION_MANUAL_RUN_UNAVAILABLE');
    expect(manualRun).toHaveBeenCalledTimes(1);
  });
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

  it('未知的 automation.* 方法当场拒，不落到某一条上', async () => {
    const f = await fixture();

    expect(await codeOf(() => runAutomation(f.ctx, 'automation.nope', {}))).toBe('UNKNOWN_METHOD');
  });

  it('在册的每一条都对得上实现，没有一条落在 UNKNOWN_METHOD 上', async () => {
    const f = await fixture();

    for (const method of AUTOMATION_METHODS.filter(
      (candidate) => !candidate.startsWith('automation.diagnostics.'),
    )) {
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

  /**
   * **插件包那条错不许原样漏到线上。**
   *
   * 解析与存储层住在 `@topos/plugin-automation`，抛的是 `AutomationError`——它引不动
   * 宿主的 `HostError`（方向反了）。而 `control.ts` 的 `failure()` 只认后者：漏过去
   * 的那一条会退回缺省的 `-32000`，于是"请改表单里那一格"与"宿主出故障了"在线上
   * 长得一模一样，而消息一个字都没变。
   */
  it('翻译层把它翻成宿主的错：类型换了，码一个字没换', async () => {
    const f = await fixture();

    const thrown = await caught(() =>
      save(f.ctx, { ...DAILY, approvedMode: 'danger-full-access' }),
    );

    expect(isAutomationError(thrown)).toBe(false);
    expect(isHostError(thrown) && thrown.code).toBe('AUTOMATION_TASK_INVALID');
  });

  /**
   * **两档错的下一步不同，`rpcCode` 是唯一分得开它们的地方。**
   *
   * 「保存失败」要用户改表单（`-32602`，界面把错摆回那一格）；「文档改坏了」要用户
   * 去改盘上那个文件，那不是这次调用的参数问题。翻译层若把所有码一律映成同一个数，
   * 这两条路在界面上就并成了一条。
   */
  it('文档改坏了走的不是"参数错"那一档', async () => {
    const f = await fixture();
    await f.seed('broken.json', '{ 这不是 JSON');

    const thrown = await caught(() => runAutomation(f.ctx, 'automation.list', {}));

    expect(isHostError(thrown) && thrown.code).toBe('AUTOMATION_TASK_CORRUPT');
    expect(isHostError(thrown) && thrown.rpcCode).toBe(-32000);
  });

  /**
   * **翻译表是闭集，加第四档必须当场停下来。**
   *
   * 上面两条各钉住一档，而它们钉不住的是**表本身有没有覆盖全**：从前那张表的键是
   * 开放的 `string`、取不到时静默不设 `rpcCode`，于是往 `AUTOMATION_ERROR_CODES` 加
   * 第四档，编译器与用例一个字都不会说，新码安静退回 `-32000`（"宿主故障"）。
   *
   * 这一条把判据落在**闭集本身**上：清单从插件包那份常量里取，多一档就多一个待答的
   * 格子，而这里的期望是逐档写死的。类型上那道闸（全量 `Record<AutomationErrorCode, …>`）
   * 是同一件事的编译期一半，本条是运行期那一半——本仓没有 CI，两半都得有。
   */
  it('三个码逐档明写自己的 rpcCode，闭集加一档这条就红', async () => {
    const f = await fixture();
    const rpcCodeFor = async (code: AutomationErrorCode): Promise<unknown> => {
      const failing = {
        ...f.ctx.store,
        listTasks: async () => {
          throw new AutomationError(code, '造出来的一条，只为看它被翻成什么');
        },
      } as AutomationStore;
      const thrown = await caught(() =>
        runAutomation({ ...f.ctx, store: failing }, 'automation.list', {}),
      );
      return isHostError(thrown) ? thrown.rpcCode : thrown;
    };

    expect(await Promise.all(AUTOMATION_ERROR_CODES.map(rpcCodeFor))).toEqual([
      -32000, -32602, -32000,
    ]);
    /*
     * 上面那条钉的是"翻出来的码对不对"，而它**杀不死把表退回开放 `Record<string, …>`
     * 那一步**：漏掉的那几档会退回 `HostError` 缺省的 `-32000`，而缺省恰好就是它们该
     * 有的值。判据因此还得再落一层——表的键集与闭集逐字对齐，漏一档、多一档都当场红。
     */
    expect(Object.keys(AUTOMATION_RPC_CODE_OF).sort()).toEqual([...AUTOMATION_ERROR_CODES].sort());
  });
});

describe('后台服务在不在：今天的诚实答案是不在', () => {
  it('没有提供方时报"当前版本没有"，而不是"停了"也不是"在跑"', async () => {
    const f = await fixture();

    expect(schedulerOf(await runAutomation(f.ctx, 'automation.list', {})).state).toBe(
      'unavailable',
    );
  });

  it('每条可用方法的回执都带着后台服务状态，运行入口拒绝不可用状态', async () => {
    const f = await fixture();
    await save(f.ctx, DAILY);
    const ctx = { ...f.ctx, manualRun: async () => 'manual:one' };

    for (const method of AUTOMATION_METHODS.filter(
      (candidate) => !candidate.startsWith('automation.diagnostics.'),
    )) {
      const params = method === 'automation.save' ? { task: DAILY } : { taskId: DAILY.taskId };
      if (method === 'automation.run') {
        expect(await codeOf(() => runAutomation(ctx, method, params))).toBe(
          'AUTOMATION_MANUAL_RUN_UNAVAILABLE',
        );
        continue;
      }
      expect(schedulerOf(await runAutomation(ctx, method, params)).state).toBe('unavailable');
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

/*
 * design §6：应用不运行时定时任务不执行，错过的触发**不补跑**——那么"错过了几次"
 * 这句话必须有人说得出来。它是**推导**出来的（空白区间 × 既有的调度判定，再与运行
 * 记录取差集），一个字节都不往 `EventStore` 里写。
 *
 * 这一段守的是它在协议上的形状；推导本身的用例在 `missed.test.ts`。
 */
describe('错过的窗口：只落在 automation.list 上，且只在说得出起点时才说', () => {
  const lastAliveAt =
    (at: number): AutomationDowntimeProbe =>
    () => ({ lastAliveEpochMs: at });

  it('停机跨过三个窗口：列表上那一行报三次，最近一次是最后那个', async () => {
    const f = await fixture();
    await save(f.ctx, DAILY);
    const ctx = f.withDowntime(lastAliveAt(SEP1_0730_SH));
    f.setNow(SEP3_0900_SH + HOUR);

    const [row] = rowsOf(await runAutomation(ctx, 'automation.list', {}));

    expect(row?.missedRuns?.count).toBe(3);
    expect(row?.missedRuns?.latestEpochMs).toBe(SEP3_0900_SH);
    expect(row?.missedRuns?.sinceEpochMs).toBe(SEP1_0730_SH);
  });

  /*
   * **"不知道"与"零次"不是一回事。** 没有起点就推不出区间，这时候在回执里写一个 0
   * 是一句凭空的好消息——界面会据此画出"没有错过任何一次"，而真相是没人知道。
   */
  it('说不出起点时那一格整个缺席，不是零次', async () => {
    const f = await fixture();
    await save(f.ctx, DAILY);
    f.setNow(SEP3_0900_SH + HOUR);

    const [row] = rowsOf(await runAutomation(f.ctx, 'automation.list', {}));

    expect(row === undefined ? 'no-row' : 'missedRuns' in row).toBe(false);
  });

  it('读数自己出岔子时同样缺席，绝不冒充"一次都没错过"', async () => {
    const f = await fixture();
    await save(f.ctx, DAILY);
    const ctx = f.withDowntime(() => {
      throw new Error('心跳读数炸了');
    });
    f.setNow(SEP3_0900_SH + HOUR);

    const [row] = rowsOf(await runAutomation(ctx, 'automation.list', {}));

    expect(row === undefined ? 'no-row' : 'missedRuns' in row).toBe(false);
  });

  /**
   * **缺席这一档必须留得下痕。**
   *
   * 上面那条守的是"不冒充零次"，而它守不住第二件事：这一格缺席在界面上与"这台机器
   * 上说不出起点"长得**一模一样**（两者画的都是同一片空白）。读数抛错却一个字都不
   * 留下的话，一个每次都读失败的探针与一个正常的缺席形态在盘上、在屏幕上、在日志里
   * 都没有任何区别。
   */
  it('读数抛错时那一条错落到调用方给的落点上，不是一句静默的 catch', async () => {
    const f = await fixture();
    await save(f.ctx, DAILY);
    const caughtByHost: unknown[] = [];
    const ctx = f.withDowntime(
      () => {
        throw new Error('心跳读数炸了');
      },
      (error) => caughtByHost.push(error),
    );
    f.setNow(SEP3_0900_SH + HOUR);

    await runAutomation(ctx, 'automation.list', {});

    expect(caughtByHost.map((one) => one instanceof Error)).toEqual([true]);
  });

  /**
   * **调度器探针那一处走的是同一个落点。**
   *
   * 这两个探针答的是两个不同的问题，但吞掉错误的后果是同一个，而调度器那一处更严重：
   * 它抛出去之后界面拿到的是 `SCHEDULER_SILENT` 那句「请到设置 → 诊断查看」，
   * 而诊断那一页显示的正是这条没被写下来的错——**一句指向空白的指路**。
   *
   * 判据落在"那条原始错误本身到了落点"（`toBe`），不是"落点被调过一次"：
   * 转成一句概括再交出去的话，读日志的人拿不到任何可照着修的东西。
   */
  it('调度器探针抛错时，那一条错同样落到调用方给的落点上', async () => {
    const f = await fixture();
    const boom = new Error('问不到后台服务');
    const caughtByHost: unknown[] = [];
    const ctx: AutomationRpcContext = {
      ...f.withProbe(() => {
        throw boom;
      }),
      onError: (error) => caughtByHost.push(error),
    };

    await runAutomation(ctx, 'automation.list', {});

    expect(caughtByHost).toEqual([boom]);
  });

  /** 读得回来的那一路一条都不许报——报了的话，真出岔子那一次淹在噪音里。 */
  it('读得回来时一条错都不报', async () => {
    const f = await fixture();
    await save(f.ctx, DAILY);
    const caughtByHost: unknown[] = [];
    const ctx = f.withDowntime(lastAliveAt(SEP1_0730_SH), (error) => caughtByHost.push(error));
    f.setNow(SEP3_0900_SH + HOUR);

    await runAutomation(ctx, 'automation.list', {});

    expect(caughtByHost).toEqual([]);
  });

  /*
   * 刚存下的这一条在空白区间里**还不存在**，给它算一个错过次数就是凭空扣一顶帽子。
   * 同理 `automation.read`：那两条的入参里没有任何东西能证明这条任务当时在册。
   */
  it('automation.save 与 automation.read 都不带这一格', async () => {
    const f = await fixture();
    const ctx = f.withDowntime(lastAliveAt(SEP1_0730_SH));
    f.setNow(SEP3_0900_SH + HOUR);

    const saved = rowOf(await save(ctx, DAILY));
    const read = rowOf(await runAutomation(ctx, 'automation.read', { taskId: DAILY.taskId }));

    expect('missedRuns' in saved).toBe(false);
    expect('missedRuns' in read).toBe(false);
  });

  it('停用的任务不报错过次数：它本来就不会跑', async () => {
    const f = await fixture();
    await save(f.ctx, { ...DAILY, enabled: false });
    const ctx = f.withDowntime(lastAliveAt(SEP1_0730_SH));
    f.setNow(SEP3_0900_SH + HOUR);

    const [row] = rowsOf(await runAutomation(ctx, 'automation.list', {}));

    expect(row === undefined ? 'no-row' : 'missedRuns' in row).toBe(false);
  });
});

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
        lastScheduledEpochMs: beatEpochMs - 1_000,
        supervision: 'on-demand',
        beatIntervalMs: 5_000,
        scheduleIntervalMs: 30_000,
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
