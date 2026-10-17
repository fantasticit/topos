/**
 * 自动化任务的存储：**两个面、两种寿命**。
 *
 * 用例一律走**真的读写**（真临时目录 + 组合根造出来的真 `DocStore` / `EventStore`），
 * 不 mock 一层再断言 mock 被调过——本模块要守的恰恰是"盘上那份东西长什么样"
 * 与"手工改过之后会怎样"，而这两件事在 mock 上一条都测不出来。
 *
 * 除此之外还守**两层之间那条接缝**：落盘层读回来的东西不经任何转换就是
 * `schedule.ts` 的入参。那一节的用例（"两层之间的接缝"）是"类型真的对得上"的唯一证据，
 * 删掉它，两层就可以各自演化到编译期都察觉不了的地步——因为本模块从不把一份喂给另一份。
 */
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_AUTOMATION_GRACE_SECONDS,
  evaluateSchedule,
  isAutomationError,
  type AutomationRunRecord,
  type AutomationTask,
} from '@/index.js';
import { createAutomationStore, type AutomationStore } from '@/node/store.js';
import { automationRunsDirSegments, automationTaskDirSegments } from '@/node/user-data.js';

const USER = 'local';
/** 注入的墙钟起点。**不许 `new Date()`**：时刻是入参，不是环境。 */
const T0 = 1_700_000_000_000;
/** 组合根注入的缺省时区。用例里**钉死**，免得同一份用例在两台机器上是两个含义。 */
const HOST_TZ = 'UTC';

/** 2026-09-01 09:00 Asia/Shanghai（= 01:00Z）。接缝那一节反复用它。 */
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
  networkRead: false,
  timeZone: 'Asia/Shanghai',
  graceSeconds: 300,
  effectiveRange: { fromDate: null, untilDate: null },
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
};

interface Fixture {
  readonly ctx: ProcessContext;
  readonly store: AutomationStore;
  /** 同一个数据根上再造一个 store：验"手工改过盘之后重新读"用它。 */
  freshStore(): AutomationStore;
  taskFile(name: string): string;
  /** 手工往任务目录里放一份文件——**模拟的就是用户拿编辑器写的那一下**。 */
  seed(name: string, contents: string): Promise<void>;
  /** 手工放一份任务文档，只覆盖想改的那几格。 */
  seedTask(name: string, fields: Record<string, unknown>): Promise<void>;
  runsDir(): string;
  advance(ms: number): void;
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
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-'));
  const ctx = createProcessContext({ home: dir, homedir: dir });
  opened.push({ ctx, dir });
  let clock = T0;
  const runsRoot = path.join(ctx.home, ...automationRunsDirSegments(USER));
  const freshStore = (): AutomationStore =>
    createAutomationStore({
      docs: ctx.docs,
      runs: ctx.storage.createEventStore<AutomationRunRecord>(runsRoot),
      userId: USER,
      now: () => clock,
      defaultTimeZone: HOST_TZ,
    });
  const taskDir = path.join(ctx.home, ...automationTaskDirSegments(USER));
  const seed = async (name: string, contents: string): Promise<void> => {
    await mkdir(taskDir, { recursive: true });
    await writeFile(path.join(taskDir, name), contents, 'utf8');
  };
  return {
    ctx,
    store: freshStore(),
    freshStore,
    taskFile: (name) => path.join(taskDir, name),
    seed,
    seedTask: async (name, fields) =>
      seed(
        name,
        JSON.stringify({
          name: '手工写的一条',
          enabled: true,
          prompt: '跑一下。',
          trigger: { kind: 'interval', every: 15, unit: 'minutes', anchorEpochMs: T0 },
          ...fields,
        }),
      ),
    runsDir: () => runsRoot,
    advance: (ms) => {
      clock += ms;
    },
  };
}

/**
 * 抛出来的到底是哪一类错。**断码不断文案。**
 *
 * 认的是 `AutomationError` 而不是宿主的 `HostError`：解析层住在
 * `@topos/plugin-automation`，它引不动宿主那个类（方向反了）。翻成 `HostError`
 * 是宿主控制面那一层的事（`automation-rpc.ts` 的 `asHostError()`），由那边的用例守。
 */
async function codeOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return isAutomationError(error) ? error.code : `不是定时任务的错：${String(error)}`;
  }
  return '没有抛错';
}

async function messageOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return '';
}

/** 读一条**必须存在**的任务。接缝那一节要的是非空的那个类型。 */
async function mustRead(store: AutomationStore, id: string): Promise<AutomationTask> {
  const task = await store.readTask(id);
  if (task === null) {
    throw new Error(`用例前提不成立：任务 ${id} 应当存在`);
  }
  return task;
}

describe('模型档案与召唤：两格都是可选的，选了就不能无声消失', () => {
  it('选了模型与专家，存进去再读回来，两格都还在', async () => {
    const f = await fixture();
    const task: AutomationTask = {
      ...DAILY,
      taskId: 'with-model-and-summon',
      modelProfileId: 'profile-fast',
      summon: { provider: 'expert-package', id: 'data-analyst' },
    };
    await f.store.writeTask(task);

    expect(await f.store.readTask('with-model-and-summon')).toEqual(task);
    // 换一个新造的 store 实例重新读盘，同一份东西不因进程内缓存而侥幸对上。
    expect(await f.freshStore().readTask('with-model-and-summon')).toEqual(task);

    const raw = JSON.parse(await readFile(f.taskFile('with-model-and-summon.json'), 'utf8')) as {
      modelProfileId?: unknown;
      summon?: unknown;
    };
    expect(raw.modelProfileId).toBe('profile-fast');
    expect(raw.summon).toEqual({ provider: 'expert-package', id: 'data-analyst' });
  });

  it('召唤一个团队同样往返，`kind` 不被悄悄改写', async () => {
    const f = await fixture();
    const task: AutomationTask = {
      ...DAILY,
      taskId: 'with-team',
      summon: { provider: '@fixture/roster', id: 'growth-squad' },
    };
    await f.store.writeTask(task);

    expect(await f.store.readTask('with-team')).toEqual(task);
  });

  it('不选这两格，读回来就是没有——不是空串、不是 null，是键本身不存在', async () => {
    const f = await fixture();
    await f.store.writeTask(DAILY);

    const task = await mustRead(f.store, 'daily-report');
    expect(task.modelProfileId).toBeUndefined();
    expect(task.summon).toBeUndefined();
    expect('modelProfileId' in task).toBe(false);
    expect('summon' in task).toBe(false);

    const raw = JSON.parse(await readFile(f.taskFile('daily-report.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    expect('modelProfileId' in raw).toBe(false);
    expect('summon' in raw).toBe(false);
  });

  it('手工写的文档只带模型、不带召唤，读回来两者分得开', async () => {
    const f = await fixture();
    await f.seedTask('model-only.json', { modelProfileId: 'profile-careful' });

    const task = await mustRead(f.store, 'model-only');
    expect(task.modelProfileId).toBe('profile-careful');
    expect(task.summon).toBeUndefined();
  });

  it('召唤缺来源（含旧形状）或标识缺失，一律拒——不猜、不退回"不召唤"', async () => {
    const f = await fixture();
    for (const [name, summon] of [
      ['old-shape', { kind: 'expert', id: 'x' }],
      ['no-id', { provider: 'expert-package' }],
      ['no-provider', { id: 'x' }],
      ['not-object', 'data-analyst'],
      ['null-id', { provider: 'expert-package', id: null }],
    ] as const) {
      await f.seedTask(`summon-${name}.json`, { summon });
      expect(await codeOf(() => f.store.readTask(`summon-${name}`))).toBe(
        'AUTOMATION_TASK_CORRUPT',
      );
    }
  });

  it('模型档案标识不是字符串或是空串，一律拒', async () => {
    const f = await fixture();
    for (const [name, modelProfileId] of [
      ['number', 123],
      ['blank', '   '],
    ] as const) {
      await f.seedTask(`model-${name}.json`, { modelProfileId });
      expect(await codeOf(() => f.store.readTask(`model-${name}`))).toBe('AUTOMATION_TASK_CORRUPT');
    }
  });

  it('改任务定义时把模型/召唤从有改成没有，读回来的确认已经清空', async () => {
    const f = await fixture();
    await f.store.writeTask({
      ...DAILY,
      modelProfileId: 'profile-fast',
      summon: { provider: 'expert-package', id: 'data-analyst' },
    });

    await f.store.writeTask(DAILY);

    const task = await mustRead(f.freshStore(), 'daily-report');
    expect(task.modelProfileId).toBeUndefined();
    expect(task.summon).toBeUndefined();
  });

  it('运行记录里的任务快照同样带得动这两格', async () => {
    const f = await fixture();
    const task: AutomationTask = {
      ...DAILY,
      modelProfileId: 'profile-fast',
      summon: { provider: '@fixture/roster', id: 'growth-squad' },
    };
    await f.store.appendRun({ task, windowKey: 'w-1', status: 'succeeded' });

    const runs = await f.freshStore().listRuns('daily-report');
    expect(runs[0]?.task.modelProfileId).toBe('profile-fast');
    expect(runs[0]?.task.summon).toEqual({ provider: '@fixture/roster', id: 'growth-squad' });
  });
});

describe('自动化任务定义：用户级 DocStore', () => {
  it('落盘的是一份人读得懂的 JSON 文档，且标识只由文件名承载', async () => {
    const f = await fixture();
    await f.store.writeTask(DAILY);

    const raw = await readFile(f.taskFile('daily-report.json'), 'utf8');
    expect(JSON.parse(raw)).toEqual({
      name: '每日晨报',
      enabled: true,
      workspaceId: 'ws-1',
      prompt: '汇总昨天的进展。',
      approvedMode: 'workspace-write',
      timeZone: 'Asia/Shanghai',
      graceSeconds: 300,
      effectiveRange: { fromDate: null, untilDate: null },
      trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
    });
    expect(raw.endsWith('\n')).toBe(true);
    expect(await f.store.readTask('daily-report')).toEqual(DAILY);
  });

  it('落点在 `users/<uid>/` 之下——保护名单靠继承这一条成立', async () => {
    const f = await fixture();
    const userDir = f.ctx.layout.user(USER).dir;

    expect(path.join(f.ctx.home, ...automationTaskDirSegments(USER)).startsWith(userDir)).toBe(
      true,
    );
    expect(f.runsDir().startsWith(userDir)).toBe(true);
  });

  it('手工新建的一份文档就是一条任务，标识取自文件名', async () => {
    const f = await fixture();
    await f.store.writeTask(DAILY);
    await f.seed(
      'weekly.json',
      JSON.stringify({
        name: '周会纪要',
        enabled: false,
        prompt: '整理本周的会议纪要。',
        approvedMode: 'read-only',
        timeZone: 'Asia/Shanghai',
        trigger: {
          kind: 'calendar',
          cadence: { unit: 'weekly', weekday: 1 },
          at: { hour: 8, minute: 30 },
        },
      }),
    );

    expect((await f.store.listTasks()).map((task) => task.taskId)).toEqual([
      'daily-report',
      'weekly',
    ]);
    expect(await f.store.readTask('weekly')).toEqual({
      taskId: 'weekly',
      name: '周会纪要',
      enabled: false,
      prompt: '整理本周的会议纪要。',
      approvedMode: 'read-only',
      networkRead: false,
      timeZone: 'Asia/Shanghai',
      graceSeconds: DEFAULT_AUTOMATION_GRACE_SECONDS,
      effectiveRange: { fromDate: null, untilDate: null },
      trigger: {
        kind: 'calendar',
        cadence: { unit: 'weekly', weekday: 1 },
        at: { hour: 8, minute: 30 },
      },
    });
  });

  it('三种触发形态、三档周期、连同生效区间原样往返', async () => {
    const f = await fixture();
    const tasks: readonly AutomationTask[] = [
      {
        ...DAILY,
        taskId: 'a',
        trigger: {
          kind: 'calendar',
          cadence: { unit: 'monthly', dayOfMonth: 31 },
          at: { hour: 0, minute: 0 },
        },
      },
      {
        ...DAILY,
        taskId: 'b',
        graceSeconds: 0,
        effectiveRange: { fromDate: '2026-01-01', untilDate: null },
        trigger: { kind: 'interval', every: 15, unit: 'minutes', anchorEpochMs: T0 },
      },
      {
        ...DAILY,
        taskId: 'c',
        timeZone: 'America/Los_Angeles',
        effectiveRange: { fromDate: null, untilDate: '2026-12-31' },
        trigger: { kind: 'interval', every: 6, unit: 'hours', anchorEpochMs: T0 },
      },
      {
        ...DAILY,
        taskId: 'd',
        effectiveRange: { fromDate: '2026-09-01', untilDate: '2026-09-30' },
        trigger: { kind: 'once', atEpochMs: SEP1_0900_SH },
      },
    ];
    for (const task of tasks) {
      await f.store.writeTask(task);
    }

    expect(await f.store.listTasks()).toEqual(tasks);
  });

  it('删除是物理删，且本就不存在时幂等返回 false', async () => {
    const f = await fixture();
    await f.store.writeTask(DAILY);

    expect(await f.store.deleteTask('daily-report')).toBe(true);
    expect(await f.store.readTask('daily-report')).toBeNull();
    expect(await f.store.deleteTask('daily-report')).toBe(false);
    expect(await f.store.listTasks()).toEqual([]);
  });

  it('缺 `enabled` 视为未启用——fail-closed，不让一份没写完的文档自己跑起来', async () => {
    const f = await fixture();
    await f.seed(
      'half.json',
      JSON.stringify({
        name: '半成品',
        prompt: '还没写完。',
        trigger: { kind: 'interval', every: 1, unit: 'minutes', anchorEpochMs: T0 },
      }),
    );

    const task = await f.store.readTask('half');
    expect(task?.enabled).toBe(false);
    // 同理，缺「预先批准」取最窄的一档。
    expect(task?.approvedMode).toBe('read-only');
  });
});

describe('时区与宽限窗：必须落盘，缺省必须说得出是什么', () => {
  it('文档里写了什么时区就存什么时区，重新读起的 store 拿到的还是它', async () => {
    const f = await fixture();
    await f.store.writeTask({ ...DAILY, timeZone: 'America/Los_Angeles' });

    const raw = JSON.parse(await readFile(f.taskFile('daily-report.json'), 'utf8')) as {
      timeZone?: unknown;
    };
    expect(raw.timeZone).toBe('America/Los_Angeles');
    expect((await mustRead(f.freshStore(), 'daily-report')).timeZone).toBe('America/Los_Angeles');
  });

  it('文档里没写时区时补上注入的那一个，且**下一次写入就落回盘上**', async () => {
    const f = await fixture();
    await f.seedTask('no-tz.json', {});

    const task = await mustRead(f.store, 'no-tz');
    expect(task.timeZone).toBe(HOST_TZ);

    // 含糊只有一次机会存在：写回去之后，这份文档在别的机器上读到的是同一个时区。
    await f.store.writeTask(task);
    const raw = JSON.parse(await readFile(f.taskFile('no-tz.json'), 'utf8')) as {
      timeZone?: unknown;
    };
    expect(raw.timeZone).toBe(HOST_TZ);
  });

  it('宽限窗按文档里写的存，重新读起的 store 拿到的还是它', async () => {
    const f = await fixture();
    await f.store.writeTask({ ...DAILY, graceSeconds: 45 });

    const raw = JSON.parse(await readFile(f.taskFile('daily-report.json'), 'utf8')) as {
      graceSeconds?: unknown;
    };
    expect(raw.graceSeconds).toBe(45);
    expect((await mustRead(f.freshStore(), 'daily-report')).graceSeconds).toBe(45);
  });

  it('宽限窗缺省取 300 秒——最窄的 0 在这里等于永远不跑，那不是 fail-closed 是静默失效', async () => {
    const f = await fixture();
    await f.seedTask('no-grace.json', {});

    expect((await mustRead(f.store, 'no-grace')).graceSeconds).toBe(
      DEFAULT_AUTOMATION_GRACE_SECONDS,
    );
    expect(DEFAULT_AUTOMATION_GRACE_SECONDS).toBeGreaterThan(0);
  });

  it('宽限窗不是非负整数、或超出一天，一律拒', async () => {
    const f = await fixture();
    for (const [name, value] of [
      ['neg', -1],
      ['frac', 1.5],
      ['huge', 86_401],
      ['text', '300'],
    ] as const) {
      await f.seedTask(`grace-${name}.json`, { graceSeconds: value });
      expect(await codeOf(() => f.store.readTask(`grace-${name}`))).toBe('AUTOMATION_TASK_CORRUPT');
    }
  });
});

describe('生效区间：本地日、闭区间', () => {
  it('两端按 `YYYY-MM-DD` 往返，缺的那一端读回来是 null', async () => {
    const f = await fixture();
    await f.seedTask('range.json', { effectiveRange: { fromDate: '2026-09-01' } });

    expect((await mustRead(f.store, 'range')).effectiveRange).toEqual({
      fromDate: '2026-09-01',
      untilDate: null,
    });
  });

  it('不是本地日、或那一天根本不存在，一律拒——ISO 时刻同样拒', async () => {
    const f = await fixture();
    for (const [name, range] of [
      ['iso', { fromDate: '2026-09-01T09:00:00+08:00' }],
      ['unreal', { fromDate: '2026-02-30' }],
      ['loose', { untilDate: '2026-9-1' }],
      ['number', { untilDate: 20_260_901 }],
    ] as const) {
      await f.seedTask(`range-${name}.json`, { effectiveRange: range });
      expect(await codeOf(() => f.store.readTask(`range-${name}`))).toBe('AUTOMATION_TASK_CORRUPT');
    }
  });

  it('起点晚于终点当场拒——那条任务永远不会触发', async () => {
    const f = await fixture();
    await f.seedTask('inverted.json', {
      effectiveRange: { fromDate: '2026-09-02', untilDate: '2026-09-01' },
    });

    expect(await codeOf(() => f.store.readTask('inverted'))).toBe('AUTOMATION_TASK_CORRUPT');
  });
});

describe('坏记录显式报错，不静默跳过', () => {
  it('解不出来的文档让整次枚举失败，而不是安静地少一条', async () => {
    const f = await fixture();
    await f.store.writeTask(DAILY);
    await f.seed('broken.json', '{ 这不是 JSON');

    expect(await codeOf(() => f.store.listTasks())).toBe('AUTOMATION_TASK_CORRUPT');
    expect(await messageOf(() => f.store.listTasks())).toContain('broken');
    expect(await codeOf(() => f.store.readTask('broken'))).toBe('AUTOMATION_TASK_CORRUPT');
  });

  it('字段缺失或类型不对同样报错', async () => {
    const f = await fixture();
    await f.seed('no-prompt.json', JSON.stringify({ name: 'x', enabled: true }));

    expect(await codeOf(() => f.store.readTask('no-prompt'))).toBe('AUTOMATION_TASK_CORRUPT');
  });

  it('未知的触发形态一律拒，不猜也不退回缺省', async () => {
    const f = await fixture();
    for (const [name, trigger] of [
      ['watcher', { kind: 'on-file-change', path: '/tmp' }],
      // cron 是**上一版的落盘形态**。它现在是未知形态，必须和别的未知形态一样被拒——
      // 悄悄接受会让一条永远不触发的任务活在盘上。
      ['legacy-cron', { kind: 'cron', expression: '0 9 * * *' }],
      ['missing', { at: { hour: 9, minute: 0 } }],
      ['nully', null],
    ] as const) {
      await f.seedTask(`kind-${name}.json`, { trigger });
      expect(await codeOf(() => f.store.readTask(`kind-${name}`))).toBe('AUTOMATION_TASK_CORRUPT');
    }
  });

  it('周期触发：档位不在闭集里、星期或日期越界，一律拒', async () => {
    const f = await fixture();
    const at = { hour: 9, minute: 0 };
    for (const [name, cadence] of [
      ['unit', { unit: 'yearly' }],
      ['no-unit', {}],
      ['weekday-high', { unit: 'weekly', weekday: 7 }],
      ['weekday-low', { unit: 'weekly', weekday: -1 }],
      ['weekday-missing', { unit: 'weekly' }],
      ['dom-high', { unit: 'monthly', dayOfMonth: 32 }],
      ['dom-low', { unit: 'monthly', dayOfMonth: 0 }],
      ['dom-frac', { unit: 'monthly', dayOfMonth: 1.5 }],
    ] as const) {
      await f.seedTask(`cad-${name}.json`, { trigger: { kind: 'calendar', cadence, at } });
      expect(await codeOf(() => f.store.readTask(`cad-${name}`))).toBe('AUTOMATION_TASK_CORRUPT');
    }
  });

  it('周期触发：时分越界一律拒', async () => {
    const f = await fixture();
    const cadence = { unit: 'daily' };
    for (const [name, at] of [
      ['hour-high', { hour: 24, minute: 0 }],
      ['hour-low', { hour: -1, minute: 0 }],
      ['minute-high', { hour: 9, minute: 60 }],
      ['minute-frac', { hour: 9, minute: 0.5 }],
      ['missing', {}],
      ['text', { hour: '09', minute: '00' }],
    ] as const) {
      await f.seedTask(`at-${name}.json`, { trigger: { kind: 'calendar', cadence, at } });
      expect(await codeOf(() => f.store.readTask(`at-${name}`))).toBe('AUTOMATION_TASK_CORRUPT');
    }
  });

  it('间隔触发：单位不在闭集里、间隔非正整数、锚点不是有效时刻，一律拒', async () => {
    const f = await fixture();
    for (const [name, trigger] of [
      ['unit', { kind: 'interval', every: 5, unit: 'seconds', anchorEpochMs: T0 }],
      ['unit-days', { kind: 'interval', every: 1, unit: 'days', anchorEpochMs: T0 }],
      ['zero', { kind: 'interval', every: 0, unit: 'minutes', anchorEpochMs: T0 }],
      ['frac', { kind: 'interval', every: 1.5, unit: 'minutes', anchorEpochMs: T0 }],
      ['anchor', { kind: 'interval', every: 5, unit: 'minutes', anchorEpochMs: 'now' }],
    ] as const) {
      await f.seedTask(`iv-${name}.json`, { trigger });
      expect(await codeOf(() => f.store.readTask(`iv-${name}`))).toBe('AUTOMATION_TASK_CORRUPT');
    }
  });

  /**
   * **锚点缺席这一档从"拒"改判成了"补"**，裁决与理由写在 `task-doc.ts` 的
   * `INTERVAL_ANCHOR_ORIGIN` 上：那一格是一个人拿编辑器写不出来的数（它的语义是绝对
   * 时间线上的一个点），而它决定的只是相位不是"哪一刻跑"——`anchor` 取周期的任意
   * 整数倍给出的是同一个窗口集合。拒掉它，用户手里就是一份读不回来、且他没有任何
   * 办法自行修好的文档。
   *
   * **写坏了仍然拒**（上面那张表里的 `anchor` 那一行）：补齐只对"没写"生效。
   */
  it('间隔触发：锚点缺席不算坏文档，补在网格原点上', async () => {
    const f = await fixture();
    await f.seedTask('iv-no-anchor.json', {
      trigger: { kind: 'interval', every: 5, unit: 'minutes' },
    });

    expect((await f.store.readTask('iv-no-anchor'))?.trigger).toEqual({
      kind: 'interval',
      every: 5,
      unit: 'minutes',
      anchorEpochMs: 0,
    });
  });

  it('单次触发：时刻不是一个有效的数字时刻，拒', async () => {
    const f = await fixture();
    for (const [name, trigger] of [
      ['iso', { kind: 'once', atEpochMs: '2026-09-01T09:00:00+08:00' }],
      ['nan', { kind: 'once', atEpochMs: Number.NaN }],
      ['missing', { kind: 'once' }],
    ] as const) {
      await f.seedTask(`once-${name}.json`, { trigger });
      expect(await codeOf(() => f.store.readTask(`once-${name}`))).toBe('AUTOMATION_TASK_CORRUPT');
    }
  });

  it('时区名拼错当场拒——否则它会安静地退回本机时区，在别的钟点上跑', async () => {
    const f = await fixture();
    await f.seedTask('tz.json', { timeZone: 'Asia/Shangai' });

    expect(await codeOf(() => f.store.readTask('tz'))).toBe('AUTOMATION_TASK_CORRUPT');
  });

  it('不叫 `.json` 的邻居不是坏记录，是根本不是任务', async () => {
    const f = await fixture();
    await f.store.writeTask(DAILY);
    await f.seed('notes.md', '这是我自己记的东西');
    await f.seed('daily-report.json.bak', '{ 半截');

    expect((await f.store.listTasks()).map((task) => task.taskId)).toEqual(['daily-report']);
  });
});

describe('预先批准：校验闸在任务文档解析层，fail-closed', () => {
  it('「完全访问」不接受——无人值守时没人能当场点头', async () => {
    const f = await fixture();
    await f.seedTask('wide.json', { approvedMode: 'danger-full-access' });

    expect(await codeOf(() => f.store.readTask('wide'))).toBe('AUTOMATION_TASK_CORRUPT');
    expect(
      await codeOf(() =>
        f.store.writeTask({ ...DAILY, approvedMode: 'danger-full-access' as never }),
      ),
    ).toBe('AUTOMATION_TASK_INVALID');
  });

  it('未知档位也拒，不当作没写', async () => {
    const f = await fixture();
    await f.seedTask('unknown-mode.json', { approvedMode: 'full' });

    expect(await codeOf(() => f.store.readTask('unknown-mode'))).toBe('AUTOMATION_TASK_CORRUPT');
  });

  /**
   * **同一格东西，交到用户手上的名字只许有一个。**
   *
   * 那一格在界面上叫「执行权限」（`topos-app` 的 `AUTOMATION_APPROVED_MODE_FIELD`，
   * 全仓唯一真相）。而解析器里两句拒绝一度各叫各的：拒「完全访问」那句说「执行权限」，
   * 挨着的档位校验那句说「预先批准」——用户拿着后一个名字去表单上找，找到的是一个
   * 不存在的格子。
   *
   * **判据是结构性的：宿主交出去的用户可见字串里不出现那个内部说法。** 不断言具体
   * 句子（`rules/user-facing-copy.md`：措辞由人守，用例守结构）；`preapproval` 一类
   * 标识符不在此列，它们不是用户读得到的东西。
   */
  it('拒绝里不许出现「预先批准」这个内部说法——界面上没有这个名字的格子', async () => {
    const f = await fixture();
    await f.seedTask('wide.json', { approvedMode: 'danger-full-access' });
    await f.seedTask('unknown-mode.json', { approvedMode: 'full' });

    const said = [
      await messageOf(() => f.store.readTask('wide')),
      await messageOf(() => f.store.readTask('unknown-mode')),
      await messageOf(() => f.store.writeTask({ ...DAILY, approvedMode: 'full' as never })),
    ];

    expect(said.every((one) => one.length > 0)).toBe(true);
    expect(said.filter((one) => one.includes('预先批准'))).toEqual([]);
  });
});

describe('两层之间的接缝：盘上读回来的就是调度层的入参', () => {
  it('读出来的一条任务不经任何转换直接喂给 `evaluateSchedule`，算得出预期的窗口', async () => {
    const f = await fixture();
    await f.store.writeTask(DAILY);

    // **没有 `as`、没有转换函数**：`readTask` 的返回值就是 `evaluateSchedule` 的第一个入参。
    const task = await mustRead(f.freshStore(), 'daily-report');
    const before = evaluateSchedule(
      task,
      { lastEvaluatedEpochMs: null },
      { epochMs: SEP1_0730_SH, timeZone: task.timeZone },
    );

    expect(before.due).toBeNull();
    expect(before.next?.startEpochMs).toBe(SEP1_0900_SH);
    expect(before.exhausted).toBe(false);

    const at = evaluateSchedule(
      task,
      { lastEvaluatedEpochMs: SEP1_0730_SH },
      { epochMs: SEP1_0900_SH, timeZone: task.timeZone },
    );

    expect(at.due?.startEpochMs).toBe(SEP1_0900_SH);
    expect(at.next?.startEpochMs).toBe(SEP2_0900_SH);
  });

  it('时区确实来自那份文档——同一条任务换个时区，算出来的窗口跟着走', async () => {
    const f = await fixture();
    await f.store.writeTask(DAILY);
    await f.store.writeTask({ ...DAILY, taskId: 'utc-report', timeZone: 'UTC' });

    const windowOf = async (id: string): Promise<number | undefined> => {
      const task = await mustRead(f.freshStore(), id);
      return evaluateSchedule(
        task,
        { lastEvaluatedEpochMs: null },
        { epochMs: SEP1_0730_SH, timeZone: task.timeZone },
      ).next?.startEpochMs;
    };

    // 东八区九点比世界时九点早八小时；两者差的正是那八小时。
    expect(await windowOf('daily-report')).toBe(SEP1_0900_SH);
    expect((await windowOf('utc-report')) ?? 0).toBe(SEP1_0900_SH + 8 * 3_600_000);
  });

  it('宽限窗确实来自那份文档——窗内算到点，窗外算错过', async () => {
    const f = await fixture();
    await f.store.writeTask({ ...DAILY, graceSeconds: 60 });

    const task = await mustRead(f.freshStore(), 'daily-report');
    const decide = (epochMs: number): ReturnType<typeof evaluateSchedule> =>
      evaluateSchedule(
        task,
        { lastEvaluatedEpochMs: SEP1_0730_SH },
        {
          epochMs,
          timeZone: task.timeZone,
        },
      );

    expect(decide(SEP1_0900_SH + 59_000).due?.startEpochMs).toBe(SEP1_0900_SH);
    const late = decide(SEP1_0900_SH + 61_000);
    expect(late.due).toBeNull();
    expect(late.missed.map((w) => w.startEpochMs)).toEqual([SEP1_0900_SH]);
  });

  it('生效区间确实来自那份文档——过了末尾日就是耗尽', async () => {
    const f = await fixture();
    await f.store.writeTask({
      ...DAILY,
      effectiveRange: { fromDate: '2026-08-01', untilDate: '2026-09-01' },
    });

    const task = await mustRead(f.freshStore(), 'daily-report');
    const after = evaluateSchedule(
      task,
      { lastEvaluatedEpochMs: SEP1_0900_SH },
      { epochMs: SEP2_0900_SH, timeZone: task.timeZone },
    );

    expect(after.next).toBeNull();
    expect(after.exhausted).toBe(true);
  });

  it('调度层算出的幂等键，落盘层直接当窗口键用——两层共用同一个字符串', async () => {
    const f = await fixture();
    await f.store.writeTask(DAILY);

    const task = await mustRead(f.store, 'daily-report');
    const decision = evaluateSchedule(
      task,
      { lastEvaluatedEpochMs: SEP1_0730_SH },
      { epochMs: SEP1_0900_SH, timeZone: task.timeZone },
    );
    const key = decision.due?.idempotencyKey ?? '';

    expect(await f.store.hasRun(task.taskId, key)).toBe(false);
    expect(await f.store.claimRun({ task, windowKey: key, status: 'claimed' })).not.toBeNull();
    expect(await f.store.hasRun(task.taskId, key)).toBe(true);
    // 同一个窗口再判一次，键不变，于是认领不到第二次。
    expect(await f.store.claimRun({ task, windowKey: key, status: 'claimed' })).toBeNull();
  });

  it('**存得进去的一定跑得起来**：store 的校验不比 `assertValidTask` 松', async () => {
    const f = await fixture();
    const tasks: readonly AutomationTask[] = [
      { ...DAILY, taskId: 'edge-grace-zero', graceSeconds: 0 },
      { ...DAILY, taskId: 'edge-grace-max', graceSeconds: 86_400 },
      {
        ...DAILY,
        taskId: 'edge-midnight',
        trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 0, minute: 0 } },
      },
      {
        ...DAILY,
        taskId: 'edge-weekday',
        trigger: {
          kind: 'calendar',
          cadence: { unit: 'weekly', weekday: 6 },
          at: { hour: 23, minute: 59 },
        },
      },
      {
        ...DAILY,
        taskId: 'edge-dom',
        trigger: {
          kind: 'calendar',
          cadence: { unit: 'monthly', dayOfMonth: 31 },
          at: { hour: 12, minute: 0 },
        },
      },
      {
        ...DAILY,
        taskId: 'edge-range',
        effectiveRange: { fromDate: '2026-09-01', untilDate: '2026-09-01' },
        trigger: { kind: 'once', atEpochMs: SEP1_0900_SH },
      },
    ];
    for (const task of tasks) {
      await f.store.writeTask(task);
    }

    // 逐条从盘上读回来再判一次：`assertValidTask` 抛错就是"存得进去、跑不起来"。
    for (const stored of await f.freshStore().listTasks()) {
      expect(() =>
        evaluateSchedule(
          stored,
          { lastEvaluatedEpochMs: null },
          { epochMs: SEP1_0730_SH, timeZone: stored.timeZone },
        ),
      ).not.toThrow();
    }
  });
});

describe('运行记录：只追加的审计', () => {
  it('按写入顺序读回，时刻取自注入的钟', async () => {
    const f = await fixture();
    await f.store.writeTask(DAILY);
    await f.store.appendRun({ task: DAILY, windowKey: 'w-1', status: 'claimed' });
    f.advance(60_000);
    await f.store.appendRun({ task: DAILY, windowKey: 'w-1', status: 'succeeded' });

    const runs = await f.store.listRuns('daily-report');
    expect(runs.map((run) => [run.status, run.at])).toEqual([
      ['claimed', T0],
      ['succeeded', T0 + 60_000],
    ]);
  });

  it('**改了任务定义，历史运行记录仍是当时那一份**', async () => {
    const f = await fixture();
    await f.store.writeTask(DAILY);
    await f.store.appendRun({ task: DAILY, windowKey: 'w-1', status: 'succeeded' });

    const revised: AutomationTask = {
      ...DAILY,
      name: '每日晚报',
      prompt: '换了一段完全不同的提示词。',
      enabled: false,
      approvedMode: 'read-only',
      timeZone: 'UTC',
      graceSeconds: 30,
      trigger: { kind: 'interval', every: 2, unit: 'hours', anchorEpochMs: T0 },
    };
    await f.store.writeTask(revised);

    // 追溯改写的两种走法各堵一次：同一个 store 实例、以及重新从盘上读起的实例。
    for (const store of [f.store, f.freshStore()]) {
      const runs = await store.listRuns('daily-report');
      expect(runs.map((run) => run.task)).toEqual([DAILY]);
    }
    expect(await f.store.readTask('daily-report')).toEqual(revised);
  });

  it('手工改坏的运行记录显式报错', async () => {
    const f = await fixture();
    await f.store.appendRun({ task: DAILY, windowKey: 'w-1', status: 'succeeded' });
    const streamDir = path.join(f.runsDir(), 'daily-report');
    const segment = (await readdir(streamDir))[0] ?? '';
    // 信封本身合法（`{"seq":n,"value":…}`），坏的是**载荷**——否则报错的是 core 的
    // 分片校验，而本用例要守的是本模块自己那道。
    await writeFile(
      path.join(streamDir, segment),
      '{"seq":2,"value":{"taskId":"daily-report"}}\n',
      {
        flag: 'a',
        encoding: 'utf8',
      },
    );

    expect(await codeOf(() => f.freshStore().listRuns('daily-report'))).toBe(
      'AUTOMATION_RUN_CORRUPT',
    );
  });
});

describe('幂等键：这个任务、这个窗口，跑过没有', () => {
  it('记过的窗口答「跑过」，别的窗口与别的任务都答「没跑过」', async () => {
    const f = await fixture();
    await f.store.appendRun({ task: DAILY, windowKey: 'w-1', status: 'succeeded' });

    expect(await f.store.hasRun('daily-report', 'w-1')).toBe(true);
    expect(await f.store.hasRun('daily-report', 'w-2')).toBe(false);
    expect(await f.store.hasRun('other-task', 'w-1')).toBe(false);
  });

  it('跳过也算处置过——错过的窗口不补跑，靠的就是这一条', async () => {
    const f = await fixture();
    await f.store.appendRun({
      task: DAILY,
      windowKey: 'w-1',
      status: 'skipped',
      detail: '后台服务当时未运行，本次触发已跳过。',
    });

    expect(await f.store.hasRun('daily-report', 'w-1')).toBe(true);
  });

  it('同一个窗口只认领得到一次，第二次不再追加记录', async () => {
    const f = await fixture();
    const first = await f.store.claimRun({ task: DAILY, windowKey: 'w-1', status: 'claimed' });
    const second = await f.store.claimRun({ task: DAILY, windowKey: 'w-1', status: 'claimed' });

    expect(first?.windowKey).toBe('w-1');
    expect(second).toBeNull();
    expect(await f.store.listRuns('daily-report')).toHaveLength(1);
  });

  it('并发认领同一个窗口，只有一次赢', async () => {
    const f = await fixture();
    const claims = await Promise.all(
      [0, 1, 2, 3].map(async () =>
        f.store.claimRun({ task: DAILY, windowKey: 'w-1', status: 'claimed' }),
      ),
    );

    expect(claims.filter((claim) => claim !== null)).toHaveLength(1);
    expect(await f.store.listRuns('daily-report')).toHaveLength(1);
  });
});

/**
 * **「最后保存时刻」取的必须是最后写入那一格，不是首次写入那一格。**
 *
 * 这一条是**在开发机上唯一测得动**的形态：本地实现里两个值几乎总是一起走（原子写
 * 每次都换一份新 inode，创建时刻因此约等于修改时刻），所以拿真盘去测，取错字段
 * 一样绿。喂一份**两个值不同**的 `stat` 才分得开。
 *
 * 它守的不是一个抽象洁癖。取 `createdAt` 在 Windows 上会拿到**任务第一次被创建**的
 * 时刻——NTFS 的文件系统隧道专为"写临时文件再改名替换"这种保存模式设计，会把原文件
 * 的创建时刻贴回同名新文件。而这份导出就是为了回答「那次编辑到底落盘没有」，
 * 报一个旧时刻等于坐实了本来要证伪的那个假设。
 */
describe('原样导出：最后保存时刻', () => {
  it('取的是最后写入那一格，不是首次写入那一格', async () => {
    const f = await fixture();
    await f.store.writeTask(DAILY);
    const CREATED = 1_700_000_000_000;
    const MODIFIED = 1_700_000_999_000;
    const store = createAutomationStore({
      docs: {
        ...f.ctx.docs,
        stat: async () => ({ bytes: 1, createdAt: CREATED, modifiedAt: MODIFIED }),
      },
      runs: f.ctx.storage.createEventStore<AutomationRunRecord>(
        path.join(f.ctx.home, ...automationRunsDirSegments(USER)),
      ),
      userId: USER,
      now: () => T0,
      defaultTimeZone: HOST_TZ,
    });

    const [row] = await store.scanRawTasks();

    expect(row?.savedAtEpochMs).toBe(MODIFIED);
  });

  /** 答不出来就那一格缺席——**不拿 0 顶上**，也不编一个时刻。 */
  it('存储后端答不出写入时刻时，那一格整个缺席', async () => {
    const f = await fixture();
    await f.store.writeTask(DAILY);
    const store = createAutomationStore({
      docs: { ...f.ctx.docs, stat: async () => undefined },
      runs: f.ctx.storage.createEventStore<AutomationRunRecord>(
        path.join(f.ctx.home, ...automationRunsDirSegments(USER)),
      ),
      userId: USER,
      now: () => T0,
      defaultTimeZone: HOST_TZ,
    });

    const [row] = await store.scanRawTasks();

    expect(row).toBeDefined();
    expect('savedAtEpochMs' in (row ?? {})).toBe(false);
  });
});
