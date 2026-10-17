/**
 * 模型手里的四件工具。
 *
 * **判据是「模型存得进去的一定跑得起来」**（tasks 5.9）：本文件里每一条建得成的任务，
 * 都要能原样喂给 `evaluateSchedule` 而不抛——那两层的上下界若漂开一格，得到的就是
 * 一条"保存成功、然后每个 tick 都在离用户最远那一层抛错"的任务。
 *
 * 用例一律走**真的读写**（真临时目录 + 组合根造出来的真 `DocStore` / `EventStore`），
 * 与 `store.test.ts` 同一条理由：这一层要守的正是"盘上那份东西长什么样"。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { Tool, ToolContext, ToolResult } from '@topos/core';
import { createProcessContext, type ProcessContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import {
  AUTOMATION_LIFECYCLE_SCOPE,
  AUTOMATION_TRIGGER_KINDS,
  DEFAULT_AUTOMATION_GRACE_SECONDS,
  MAX_AUTOMATION_GRACE_SECONDS,
  evaluateSchedule,
  type AutomationRunRecord,
  type AutomationTask,
} from '@/index.js';
import { createAutomationStore, type AutomationStore } from '@/node/store.js';
import {
  AUTOMATION_TOOL_NAMES,
  createAutomationTools,
  type AutomationWorkspaceCandidate,
} from '@/node/tools/index.js';
import { AUTOMATION_CREATE_SCHEMA } from '@/node/tools/schema.js';
import type { AutomationSchedulerStatus } from '@/node/wiring.js';
import { automationRunsDirSegments, automationTaskDirSegments } from '@/node/user-data.js';

const USER = 'local';
/** 注入的墙钟。**不许 `new Date()`**：时刻是入参，不是环境。 */
const T0 = Date.UTC(2026, 8, 1, 0, 0, 0);
/** 组合根注入的缺省时区。用例里钉死，免得同一份用例在两台机器上是两个含义。 */
const HOST_TZ = 'UTC';

/**
 * 四件工具**一个字段都不碰 `ToolContext`**：它们的入口是注入的 store 与探针，
 * 不是工作区文件系统。这里给一个空壳，哪天有人开始读它，读到的是 `undefined`
 * 并当场炸掉——而不是静默拿到一个错值。
 */
const NO_TOOL_CONTEXT = {} as ToolContext;

const RUNNING: AutomationSchedulerStatus = {
  state: 'running',
  detail: '后台服务运行正常，定时任务将按计划执行。',
};

/** 探针答不上来的那一档。**用例断言的是这句话有没有被原样带进回执**，不是它的措辞。 */
const SILENT: AutomationSchedulerStatus = {
  state: 'unhealthy',
  detail: '这一档的说法由探针给，回执只负责原样转达。',
};

interface Fixture {
  readonly ctx: ProcessContext;
  readonly store: AutomationStore;
  call(name: string, input: Record<string, unknown>): Promise<ToolResult>;
  /** 换一份探针读数再造一套工具（回执那两条用）。 */
  callWith(
    status: AutomationSchedulerStatus,
    name: string,
    input: Record<string, unknown>,
  ): Promise<ToolResult>;
  tools(): readonly Tool[];
  /** 手工往任务目录里放一份文件——模拟的就是用户拿编辑器写的那一下。 */
  seed(name: string, contents: string): Promise<void>;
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
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-tools-'));
  const ctx = createProcessContext({ home: dir, homedir: dir });
  opened.push({ ctx, dir });
  const store = createAutomationStore({
    docs: ctx.docs,
    runs: ctx.storage.createEventStore<AutomationRunRecord>(
      path.join(ctx.home, ...automationRunsDirSegments(USER)),
    ),
    userId: USER,
    now: () => T0,
    defaultTimeZone: HOST_TZ,
  });
  const taskDir = path.join(ctx.home, ...automationTaskDirSegments(USER));
  const toolsWith = (status: AutomationSchedulerStatus): readonly Tool[] =>
    createAutomationTools({
      store,
      workspaceId: 'ws-1',
      knownWorkspaces: async () => [
        { id: 'ws-1', name: '研发' },
        { id: 'ws-2', name: '市场' },
      ],
      scheduler: () => status,
      now: () => T0,
      defaultTimeZone: HOST_TZ,
    });
  const callWith = async (
    status: AutomationSchedulerStatus,
    name: string,
    input: Record<string, unknown>,
  ): Promise<ToolResult> => {
    const tool = toolsWith(status).find((one) => one.name === name);
    if (tool === undefined) {
      throw new Error(`没有这件工具：${name}`);
    }
    return tool.execute(input, NO_TOOL_CONTEXT);
  };
  return {
    ctx,
    store,
    tools: () => toolsWith(RUNNING),
    call: (name, input) => callWith(RUNNING, name, input),
    callWith,
    seed: async (name, contents) => {
      await mkdir(taskDir, { recursive: true });
      await writeFile(path.join(taskDir, name), contents, 'utf8');
    },
  };
}

/** 一条建得成的最小任务。**十二格里的必填五格**。 */
const MINIMAL = {
  taskId: 'daily-digest',
  name: '每日晨报',
  prompt: '读一遍昨天的提交，把要点写进知识库。',
  workspaceId: 'ws-1',
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
} as const;

/**
 * 换一种「已登记工作区」的读法，去走「`workspaceId` 那一格缺席」那条路。
 *
 * `workspaceId` 参数是**本次运行所在的**那一个（产线上由 `WorkspaceScope` 给，必有值；
 * 缺席那一档留给直接调 `createAutomationTools` 的调用方）。
 */
async function refuseWith(
  fx: Fixture,
  knownWorkspaces: () => Promise<readonly AutomationWorkspaceCandidate[]>,
  workspaceId?: string,
): Promise<ToolResult> {
  const tool = createAutomationTools({
    store: fx.store,
    ...(workspaceId === undefined ? {} : { workspaceId }),
    knownWorkspaces,
    scheduler: () => RUNNING,
    now: () => T0,
    defaultTimeZone: HOST_TZ,
  }).find((one) => one.name === 'automation_create');
  if (tool === undefined) {
    throw new Error('没有这件工具：automation_create');
  }
  return tool.execute({ ...MINIMAL, workspaceId: undefined }, NO_TOOL_CONTEXT);
}

/** 下一次触发那一刻；读不回来就是 `NaN`（那样断言必然红，不会蒙对）。 */
function nextOf(task: AutomationTask | null): number {
  if (task === null) {
    return Number.NaN;
  }
  const decision = evaluateSchedule(
    task,
    { lastEvaluatedEpochMs: T0 },
    { epochMs: T0, timeZone: task.timeZone },
  );
  return decision.next?.startEpochMs ?? Number.NaN;
}

/** 落盘那一份的相位锚点；不是间隔那一档就是 `NaN`（那样断言必然红，不会蒙对）。 */
function anchorOf(task: AutomationTask | null): number {
  return task?.trigger.kind === 'interval' ? task.trigger.anchorEpochMs : Number.NaN;
}

/** 周期网格上**严格晚于**某一刻的那一格。锚点该长什么样，用例这一侧自己算一遍。 */
const gridAfter = (epochMs: number, periodMs: number): number =>
  (Math.floor(epochMs / periodMs) + 1) * periodMs;

/** 换一个保存时刻再改一次：相位锚点跟不跟着保存时刻走，只有这样才看得见。 */
async function updateAt(
  fx: Fixture,
  nowEpochMs: number,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  const tool = createAutomationTools({
    store: fx.store,
    workspaceId: 'ws-1',
    scheduler: () => RUNNING,
    now: () => nowEpochMs,
    defaultTimeZone: HOST_TZ,
  }).find((one) => one.name === 'automation_update');
  if (tool === undefined) {
    throw new Error('没有这件工具：automation_update');
  }
  return tool.execute(input, NO_TOOL_CONTEXT);
}

/** 存得进去的一定跑得起来：把落盘那份原样喂给调度层。 */
function schedulable(task: AutomationTask): boolean {
  evaluateSchedule(task, { lastEvaluatedEpochMs: null }, { epochMs: T0, timeZone: task.timeZone });
  return true;
}

/**
 * schema 里 `trigger` 那一格给出了哪几个变体。
 *
 * **写在用例这一侧、且从真正交给模型的那份 schema 上现读**：另抄一份常量的话，
 * 把 schema 改成"接受任意字符串"这个变异不会让任何一条断言变红。
 */
function triggerVariantKindsOf(schema: { readonly properties: Readonly<Record<string, unknown>> }) {
  const trigger = schema.properties.trigger;
  if (typeof trigger !== 'object' || trigger === null) {
    return [];
  }
  // 变体表挂在 `anyOf` 上，不是 `oneOf`：三个变体的 `kind` 互斥，两者在这一格上判出
  // 来的是同一件事，而 OpenAI 那条协议的结构化输出只认得前者（理由写在 `schema.ts`
  // 的 `TRIGGER` 上）。读死这个键，是为了它哪天被换回去时这一条当场红。
  const variants = (trigger as { readonly anyOf?: unknown }).anyOf;
  if (!Array.isArray(variants)) {
    return [];
  }
  return variants.map((variant: unknown) => {
    const properties = (variant as { readonly properties?: unknown }).properties;
    if (typeof properties !== 'object' || properties === null) {
      return undefined;
    }
    const kind = (properties as { readonly kind?: unknown }).kind;
    if (typeof kind !== 'object' || kind === null) {
      return undefined;
    }
    return (kind as { readonly const?: unknown }).const;
  });
}

describe('定时任务的四件工具', () => {
  it('四件都在，名字与顺序就是那张表', async () => {
    const fx = await fixture();

    expect(fx.tools().map((tool) => tool.name)).toEqual([...AUTOMATION_TOOL_NAMES]);
    expect(fx.tools().map((tool) => tool.uiPresentation)).toEqual([
      { title: '新建定时任务', tone: 'rose', icon: 'hourglass' },
      { title: '查看定时任务', tone: 'rose', icon: 'list-checks' },
      { title: '修改定时任务', tone: 'rose', icon: 'square-pen' },
      { title: '删除定时任务', tone: 'rose', icon: 'eraser' },
    ]);
  });

  it('十二格逐格落盘：给全了，读回来的每一格都是给进去的那一格', async () => {
    const fx = await fixture();

    const result = await fx.call('automation_create', {
      ...MINIMAL,
      timeZone: 'Asia/Shanghai',
      approvedMode: 'workspace-write',
      enabled: true,
      graceSeconds: 600,
      summon: { provider: '@fixture/roster', id: 'growth' },
      modelProfileId: 'profile-a',
      effectiveRange: { fromDate: '2026-09-01', untilDate: '2026-12-31' },
    });
    const stored = await fx.store.readTask('daily-digest');

    expect({ ok: result.ok, stored }).toEqual({
      ok: true,
      stored: {
        taskId: 'daily-digest',
        name: '每日晨报',
        enabled: true,
        workspaceId: 'ws-1',
        prompt: MINIMAL.prompt,
        modelProfileId: 'profile-a',
        summon: { provider: '@fixture/roster', id: 'growth' },
        approvedMode: 'workspace-write',
        networkRead: false,
        timeZone: 'Asia/Shanghai',
        graceSeconds: 600,
        effectiveRange: { fromDate: '2026-09-01', untilDate: '2026-12-31' },
        trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
      },
    });
  });

  it('两个并发创建同一标识时只有一个成功，另一条不会静默覆盖', async () => {
    const fx = await fixture();

    const results = await Promise.all([
      fx.call('automation_create', { ...MINIMAL, prompt: '第一份' }),
      fx.call('automation_create', { ...MINIMAL, prompt: '第二份' }),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toHaveLength(1);
    expect(['第一份', '第二份']).toContain((await fx.store.readTask(MINIMAL.taskId))?.prompt);
  });

  it('并发修改不同字段时后一项基于最新版本，不丢掉前一项', async () => {
    const fx = await fixture();
    await fx.call('automation_create', MINIMAL);

    const results = await Promise.all([
      fx.call('automation_update', { taskId: MINIMAL.taskId, name: '新名字' }),
      fx.call('automation_update', { taskId: MINIMAL.taskId, prompt: '新指令' }),
    ]);
    const stored = await fx.store.readTask(MINIMAL.taskId);

    expect(results.every((result) => result.ok)).toBe(true);
    expect({ name: stored?.name, prompt: stored?.prompt }).toEqual({
      name: '新名字',
      prompt: '新指令',
    });
  });

  describe('cron 在 schema 那一层就写不出来', () => {
    it('trigger 只有三个变体，且它们的 kind 是闭集', () => {
      expect(triggerVariantKindsOf(AUTOMATION_CREATE_SCHEMA)).toEqual([
        'calendar',
        'interval',
        'once',
      ]);
    });

    /**
     * **断言不止"失败了"，还要断"失败时说得出该改成什么"。**
     *
     * 变异检验实测：把闭集那道判断整个拿掉，这条仍然绿——因为一个 `kind: 'cron'`
     * 的对象会一路掉到 `once` 那一支，然后因为没有 `date` 而失败。**同样是 `ok:
     * false`，但模型读到的是「执行日期必须是一段非空文本」**，它会去补一个日期，
     * 而不是换一种触发形态。于是判据挪到有区分力的这一层：那条错必须把三种形态
     * 摆出来。
     */
    it('真写了一条 cron 表达式：当场失败、盘上一条都没有，且错误里摆出那三种形态', async () => {
      const fx = await fixture();

      const result = await fx.call('automation_create', {
        ...MINIMAL,
        trigger: { kind: 'cron', expression: '0 9 * * *' },
      });

      expect({
        ok: result.ok,
        code: result.code,
        unnamed: AUTOMATION_TRIGGER_KINDS.filter((kind) => !result.output.includes(kind)),
        tasks: await fx.store.listTasks(),
      }).toEqual({ ok: false, code: 'invalid-input', unnamed: [], tasks: [] });
    });
  });

  describe('workspaceId 必填', () => {
    it('不给就建不出来，且把可选的工作区列出来', async () => {
      const fx = await fixture();

      const result = await fx.call('automation_create', {
        ...MINIMAL,
        workspaceId: undefined,
      });

      /*
       * **候选列成「名称（id）」**：只给 id 的话，模型拿着内部标识去问用户"要 ws-1 还是
       * ws-2"，而用户在界面上看到的是名称。两样都得在：名称给用户看，id 填进参数。
       */
      expect({
        ok: result.ok,
        code: result.code,
        ids: ['ws-1', 'ws-2'].every((id) => result.output.includes(id)),
        names: ['研发', '市场'].every((name) => result.output.includes(name)),
        tasks: await fx.store.listTasks(),
      }).toEqual({ ok: false, code: 'invalid-input', ids: true, names: true, tasks: [] });
    });

    it('列不出可选工作区时照样拒绝，不因为列不出来就放行', async () => {
      const fx = await fixture();

      const result = await refuseWith(fx, () => Promise.reject(new Error('读不出登记')));

      /*
       * **判据不能停在 `ok: false`**：把 `workspaceChoicesOf` 的 catch 摘掉，rejection
       * 会被外层接住、同样得到一次 `invalid-input` 失败——但那句话是「定时任务操作失败：
       * 读不出登记」，模型读完不知道自己该补哪一格。闸有没有放掉，看的是这条错还说不说
       * 得出下一步（与 cron 那条同一个判据，tasks 11.5）。
       */
      expect({
        ok: result.ok,
        code: result.code,
        says: result.output.includes('workspaceId'),
        tasks: await fx.store.listTasks(),
      }).toEqual({ ok: false, code: 'invalid-input', says: true, tasks: [] });
    });

    it('列不出登记时不把本次这一个冒充成全部——读失败不是一份空清单', async () => {
      const fx = await fixture();

      const unreadable = await refuseWith(
        fx,
        () => Promise.reject(new Error('读不出登记')),
        'ws-1',
      );
      const onlyOne = await refuseWith(fx, async () => [{ id: 'ws-1', name: '研发' }], 'ws-1');

      /*
       * **对拍 + 钉住有害的那句话**：这两次的事实截然不同——一次是"登记读不回来"，
       * 一次是"登记里确实只有这一个"。此前 `.catch(() => [])` 把前者压成后者，于是
       * 模型收到一份看着完整的候选清单（就 `ws-1` 一个），它据此挑一个、不再问用户；
       * 而真实情况可能是那台机器上还有另外五个。
       *
       * 只对拍"两句不同"不够：实现里加一个随机后缀也能让它绿。所以另一格直接钉那句
       * 有名有姓的话——读不出登记时**不许出现"可选的工作区"这种冒充完整清单的说法**。
       */
      expect({
        ok: unreadable.ok,
        same: unreadable.output === onlyOne.output,
        pretends: unreadable.output.includes('可选的工作区'),
      }).toEqual({ ok: false, same: false, pretends: false });
    });

    it('压根没接登记这条线时同样不冒充——"没人问过"不是"一个都没有"', async () => {
      const fx = await fixture();
      const tool = createAutomationTools({
        store: fx.store,
        workspaceId: 'ws-1',
        scheduler: () => RUNNING,
        now: () => T0,
        defaultTimeZone: HOST_TZ,
      }).find((one) => one.name === 'automation_create');

      const result = await tool?.execute({ ...MINIMAL, workspaceId: undefined }, NO_TOOL_CONTEXT);

      /*
       * `knownWorkspaces` 整格缺席是第三种来路（前两种是读失败与真的空表），它同样
       * **不是一个关于用户机器的事实**——调用方只是没接线。归进"答不出来"那一档，
       * 否则一句"可选的工作区：ws-1"会从"没人问过"里长出来。
       */
      expect({
        ok: result?.ok,
        pretends: result?.output.includes('可选的工作区'),
        says: result?.output.includes('workspaceId'),
      }).toEqual({ ok: false, pretends: false, says: true });
    });
  });

  describe('缺省取窄的那一档', () => {
    it('不给 approvedMode 就是只读', async () => {
      const fx = await fixture();

      await fx.call('automation_create', MINIMAL);

      expect((await fx.store.readTask('daily-digest'))?.approvedMode).toBe('read-only');
    });

    it('要可写入工作区必须显式写出来', async () => {
      const fx = await fixture();

      await fx.call('automation_create', { ...MINIMAL, approvedMode: 'workspace-write' });

      expect((await fx.store.readTask('daily-digest'))?.approvedMode).toBe('workspace-write');
    });

    it('完全访问那一档在解析层就被拒，schema 里也没有它', async () => {
      const fx = await fixture();

      const result = await fx.call('automation_create', {
        ...MINIMAL,
        approvedMode: 'danger-full-access',
      });
      const modes = (
        AUTOMATION_CREATE_SCHEMA.properties.approvedMode as { readonly enum?: readonly string[] }
      ).enum;

      expect({ ok: result.ok, modes, tasks: await fx.store.listTasks() }).toEqual({
        ok: false,
        modes: ['read-only', 'workspace-write'],
        tasks: [],
      });
    });

    it('不给 enabled 就是停用，而且回执里说得出这一条', async () => {
      const fx = await fixture();

      const result = await fx.call('automation_create', MINIMAL);

      expect({
        enabled: (await fx.store.readTask('daily-digest'))?.enabled,
        saysDisabled: result.output.includes('automation_update'),
      }).toEqual({ enabled: false, saysDisabled: true });
    });

    it('不给 graceSeconds / timeZone 就补缺省，且补上的那一份落了盘', async () => {
      const fx = await fixture();

      await fx.call('automation_create', MINIMAL);
      const stored = await fx.store.readTask('daily-digest');

      expect({ grace: stored?.graceSeconds, tz: stored?.timeZone }).toEqual({
        grace: DEFAULT_AUTOMATION_GRACE_SECONDS,
        tz: HOST_TZ,
      });
    });
  });

  describe('上下界与 task-doc 是同一组数——存得进去的一定跑得起来', () => {
    it('宽限窗取到上界仍然存得进，且调度层收得下', async () => {
      const fx = await fixture();

      const result = await fx.call('automation_create', {
        ...MINIMAL,
        graceSeconds: MAX_AUTOMATION_GRACE_SECONDS,
      });
      const stored = await fx.store.readTask('daily-digest');

      expect({ ok: result.ok, runs: stored !== null && schedulable(stored) }).toEqual({
        ok: true,
        runs: true,
      });
    });

    it('宽限窗越上界一秒就存不进——工具层不比落盘层松一格', async () => {
      const fx = await fixture();

      const result = await fx.call('automation_create', {
        ...MINIMAL,
        graceSeconds: MAX_AUTOMATION_GRACE_SECONDS + 1,
      });

      expect({ ok: result.ok, tasks: await fx.store.listTasks() }).toEqual({
        ok: false,
        tasks: [],
      });
    });

    it('三种触发形态建出来的任务，调度层一律收得下', async () => {
      const fx = await fixture();

      await fx.call('automation_create', { ...MINIMAL, taskId: 'a' });
      await fx.call('automation_create', {
        ...MINIMAL,
        taskId: 'b',
        trigger: { kind: 'interval', every: 30, unit: 'minutes' },
      });
      await fx.call('automation_create', {
        ...MINIMAL,
        taskId: 'c',
        trigger: { kind: 'once', date: '2026-09-02', at: { hour: 9, minute: 30 } },
      });
      const tasks = await fx.store.listTasks();

      expect({ count: tasks.length, runs: tasks.every(schedulable) }).toEqual({
        count: 3,
        runs: true,
      });
    });

    it('间隔那一档的相位锚点由工具算：落在周期网格上，且严格晚于此刻', async () => {
      const fx = await fixture();

      await fx.call('automation_create', {
        ...MINIMAL,
        trigger: { kind: 'interval', every: 30, unit: 'minutes' },
      });
      const trigger = (await fx.store.readTask('daily-digest'))?.trigger;
      const anchor = trigger?.kind === 'interval' ? trigger.anchorEpochMs : Number.NaN;

      expect({ onGrid: anchor % 1_800_000 === 0, ahead: anchor > T0 }).toEqual({
        onGrid: true,
        ahead: true,
      });
    });

    it('单次那一档按任务自己的时区解析成绝对时刻', async () => {
      const fx = await fixture();

      await fx.call('automation_create', {
        ...MINIMAL,
        timeZone: 'Asia/Shanghai',
        trigger: { kind: 'once', date: '2026-09-02', at: { hour: 9, minute: 30 } },
      });
      const trigger = (await fx.store.readTask('daily-digest'))?.trigger;

      expect(trigger).toEqual({ kind: 'once', atEpochMs: Date.UTC(2026, 8, 2, 1, 30) });
    });
  });

  describe('taskId 重名即失败，不静默覆盖', () => {
    it('第二次建同一个标识：失败，且盘上那条仍是第一条', async () => {
      const fx = await fixture();

      await fx.call('automation_create', MINIMAL);
      const again = await fx.call('automation_create', { ...MINIMAL, name: '换了个名字' });

      expect({
        ok: again.ok,
        code: again.code,
        name: (await fx.store.readTask('daily-digest'))?.name,
      }).toEqual({ ok: false, code: 'invalid-input', name: '每日晨报' });
    });

    it('标识本身不合法时当场拒，不落一份读不回来的文档', async () => {
      const fx = await fixture();

      const result = await fx.call('automation_create', { ...MINIMAL, taskId: '../逃出去' });

      expect({ ok: result.ok, tasks: await fx.store.listTasks() }).toEqual({
        ok: false,
        tasks: [],
      });
    });
  });

  describe('回执要带两样', () => {
    it('带调度器状态：探针说什么，回执原样转达什么', async () => {
      const fx = await fixture();

      const result = await fx.callWith(SILENT, 'automation_create', MINIMAL);

      expect(result.output.includes(SILENT.detail)).toBe(true);
    });

    it('带语义契约，且与编辑页那段取同一个常量', async () => {
      const fx = await fixture();

      const result = await fx.call('automation_create', MINIMAL);

      expect(result.output.includes(AUTOMATION_LIFECYCLE_SCOPE)).toBe(true);
    });

    it('探针自己炸了也不翻成一句乐观的话', async () => {
      const fx = await fixture();
      const tool = createAutomationTools({
        store: fx.store,
        workspaceId: 'ws-1',
        scheduler: () => {
          throw new Error('探针炸了');
        },
        now: () => T0,
        defaultTimeZone: HOST_TZ,
      }).find((one) => one.name === 'automation_create');

      const result = await tool?.execute(MINIMAL, NO_TOOL_CONTEXT);

      expect({ ok: result?.ok, optimistic: result?.output.includes(RUNNING.detail) }).toEqual({
        ok: true,
        optimistic: false,
      });
    });
  });

  describe('automation_list', () => {
    it('列出已有的任务，并带上调度器状态', async () => {
      const fx = await fixture();
      await fx.call('automation_create', { ...MINIMAL, taskId: 'a', name: '甲' });
      await fx.call('automation_create', { ...MINIMAL, taskId: 'b', name: '乙' });

      const result = await fx.callWith(SILENT, 'automation_list', {});

      expect({
        ok: result.ok,
        ids: ['a', 'b'].every((id) => result.output.includes(id)),
        scheduler: result.output.includes(SILENT.detail),
      }).toEqual({ ok: true, ids: true, scheduler: true });
    });

    it('一条都没有时也是成功，不是失败', async () => {
      const fx = await fixture();

      const result = await fx.call('automation_list', {});

      expect(result.ok).toBe(true);
    });

    it('读不回来的那一份如实报出来，不让它从清单上消失', async () => {
      const fx = await fixture();
      await fx.call('automation_create', MINIMAL);
      await fx.seed('broken.json', '{ 这不是 JSON');

      const result = await fx.call('automation_list', {});

      expect({
        ok: result.ok,
        broken: result.output.includes('broken'),
        good: result.output.includes('daily-digest'),
      }).toEqual({ ok: true, broken: true, good: true });
    });
  });

  describe('automation_update', () => {
    it('只改给出的那几格，没给的一格不动', async () => {
      const fx = await fixture();
      await fx.call('automation_create', { ...MINIMAL, graceSeconds: 600 });

      const result = await fx.call('automation_update', {
        taskId: 'daily-digest',
        enabled: true,
        prompt: '换一段提示词。',
      });
      const stored = await fx.store.readTask('daily-digest');

      expect({
        ok: result.ok,
        enabled: stored?.enabled,
        prompt: stored?.prompt,
        grace: stored?.graceSeconds,
        name: stored?.name,
      }).toEqual({
        ok: true,
        enabled: true,
        prompt: '换一段提示词。',
        grace: 600,
        name: '每日晨报',
      });
    });

    it('停用也走它', async () => {
      const fx = await fixture();
      await fx.call('automation_create', { ...MINIMAL, enabled: true });

      await fx.call('automation_update', { taskId: 'daily-digest', enabled: false });

      expect((await fx.store.readTask('daily-digest'))?.enabled).toBe(false);
    });

    it('换触发形态时整格替换，且新的那一格照样过同一套校验', async () => {
      const fx = await fixture();
      await fx.call('automation_create', MINIMAL);

      const bad = await fx.call('automation_update', {
        taskId: 'daily-digest',
        trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 26, minute: 0 } },
      });
      const good = await fx.call('automation_update', {
        taskId: 'daily-digest',
        trigger: { kind: 'interval', every: 2, unit: 'hours' },
      });

      expect({
        bad: bad.ok,
        good: good.ok,
        kind: (await fx.store.readTask('daily-digest'))?.trigger.kind,
      }).toEqual({ bad: false, good: true, kind: 'interval' });
    });

    /**
     * **不给 `trigger` 的更新一个字都不许碰相位锚点。**
     *
     * 锚点是间隔那一档的时间线起点（窗口是 `anchor + k × 周期`），而幂等键正是键在窗口
     * 起点上的。一次"只改个名字"若把锚点重算到保存那一刻，整条时间线就平移了：**已经
     * 跑过的窗口全部变成没跑过的新窗口**，于是一条每半小时一次的任务在改名之后立刻补跑
     * 一遍，而运行记录上看不出任何异常——两条记录的 `windowKey` 本来就不同。
     *
     * `input.ts:57-77` 那二十行论证此前零覆盖。它给的那个变异（把 `trigger` 加进
     * `previousFieldsOf`）**其实是个空操作**：`trigger` 由 `taskFromToolInput` 另行赋值，
     * 那张表里多一格没有任何读者。真正杀得死这条论证的变异只有一个——不给 `trigger` 时
     * 把已落盘的那一份再送一遍 `triggerDocOf`。下面这两条分别钉它的两半。
     */
    it('只改名字时相位锚点原封不动，不跟着保存时刻走', async () => {
      const fx = await fixture();
      await fx.call('automation_create', {
        ...MINIMAL,
        trigger: { kind: 'interval', every: 30, unit: 'minutes' },
      });
      const created = anchorOf(await fx.store.readTask('daily-digest'));

      // 保存时刻挪到三小时零七分之后，且刻意不落在半小时网格上。
      const later = T0 + 3 * 3_600_000 + 7 * 60_000;
      await updateAt(fx, later, { taskId: 'daily-digest', name: '换了个名字' });
      const kept = anchorOf(await fx.store.readTask('daily-digest'));

      expect({ created, kept, recomputed: kept === gridAfter(later, 1_800_000) }).toEqual({
        created: gridAfter(T0, 1_800_000),
        kept: gridAfter(T0, 1_800_000),
        recomputed: false,
      });
    });

    /**
     * 另一半：**显式换一格 `trigger` 时锚点必须重算**，而且是相对这一次保存的时刻。
     *
     * 少了这一条，"永远沿用旧锚点"这个变异就活得下来——那会让一条从每小时改成每五分钟
     * 的任务，把锚点留在一个小时的网格上，于是它头一个小时里一次都不跑。
     */
    it('显式换 trigger 时锚点按这一次保存的时刻重算，且仍落在新周期的网格上', async () => {
      const fx = await fixture();
      await fx.call('automation_create', {
        ...MINIMAL,
        trigger: { kind: 'interval', every: 30, unit: 'minutes' },
      });

      const later = T0 + 3 * 3_600_000 + 7 * 60_000;
      await updateAt(fx, later, {
        taskId: 'daily-digest',
        trigger: { kind: 'interval', every: 5, unit: 'minutes' },
      });
      const anchor = anchorOf(await fx.store.readTask('daily-digest'));

      expect({ anchor, ahead: anchor > later }).toEqual({
        anchor: gridAfter(later, 300_000),
        ahead: true,
      });
    });

    it('没有这条任务时失败，且把已有的标识列出来', async () => {
      const fx = await fixture();
      await fx.call('automation_create', MINIMAL);

      const result = await fx.call('automation_update', { taskId: 'unknown-task', enabled: true });

      expect({ ok: result.ok, lists: result.output.includes('daily-digest') }).toEqual({
        ok: false,
        lists: true,
      });
    });

    it('已有清单里带上读不回来的那几份，不让它们从这条错里消失', async () => {
      const fx = await fixture();
      await fx.call('automation_create', MINIMAL);
      await fx.seed('broken.json', '{ 这不是 JSON');

      const result = await fx.call('automation_update', { taskId: 'unknown-task', enabled: true });

      /*
       * **判据是"那条错说不说得出下一步"**：清单里少了 `broken`，模型据此认定这个标识
       * 从来不存在，下一步会去 `automation_create` 一条同名的——那一次会被 `readTask`
       * 抛的 CORRUPT 挡下（覆盖不了任何东西），但白绕一轮，而且用户读到的是两句互相
       * 矛盾的话。
       *
       * `apart` 那一格钉的是**摆在哪儿**：把 failures 直接并进「已有的是：…」里同样能让
       * `broken` 出现，而那等于告诉模型它是一条正常的既有任务。它必须落在单独那几行上。
       */
      expect({
        ok: result.ok,
        good: result.output.includes('daily-digest'),
        broken: result.output.includes('broken'),
        apart: result.output.includes('读不回来'),
      }).toEqual({ ok: false, good: true, broken: true, apart: true });
    });

    it('把 summon 显式置空即取消召唤', async () => {
      const fx = await fixture();
      await fx.call('automation_create', {
        ...MINIMAL,
        summon: { provider: '@fixture/roster', id: 'growth' },
      });

      await fx.call('automation_update', { taskId: 'daily-digest', summon: null });

      expect((await fx.store.readTask('daily-digest'))?.summon).toBeUndefined();
    });

    it.each([
      'enabled',
      'workspaceId',
      'approvedMode',
      'graceSeconds',
      'timeZone',
      'name',
      'prompt',
    ])('不可清空的格 %s 给 null 被拒，任务原样不动', async (field) => {
      const fx = await fixture();
      await fx.call('automation_create', MINIMAL);
      const before = await fx.store.readTask('daily-digest');

      const result = await fx.call('automation_update', { taskId: 'daily-digest', [field]: null });

      expect({ ok: result.ok, named: result.output.includes(field) }).toEqual({
        ok: false,
        named: true,
      });
      expect(await fx.store.readTask('daily-digest')).toEqual(before);
    });
  });

  describe('automation_delete', () => {
    it('删得掉，删完盘上就没有了', async () => {
      const fx = await fixture();
      await fx.call('automation_create', MINIMAL);

      const result = await fx.call('automation_delete', { taskId: 'daily-digest' });

      expect({ ok: result.ok, tasks: await fx.store.listTasks() }).toEqual({
        ok: true,
        tasks: [],
      });
    });

    it('本来就没有这条时如实报失败，不假装删过', async () => {
      const fx = await fixture();

      const result = await fx.call('automation_delete', { taskId: 'unknown-task' });

      expect({ ok: result.ok, code: result.code }).toEqual({
        ok: false,
        code: 'invalid-input',
      });
    });

    it('已有清单里带上读不回来的那几份——用户要删的多半正是那一份', async () => {
      const fx = await fixture();
      await fx.seed('broken.json', '{ 这不是 JSON');

      const result = await fx.call('automation_delete', { taskId: 'unknown-task' });

      /*
       * 删除这一侧比修改那一侧更要紧：**一份读不回来的文档，用户唯一的处置办法就是删掉它**，
       * 而这条错恰好是他问"到底有哪些"的时候得到的答案（`deleteTask` 物理删、不经解析，
       * 只要文件名本身是个合法标识就删得掉）。少列一条，那份坏文档就此无人认领。
       *
       * `apart` 同上：它必须单独摆着，不能混进「已有的是：…」冒充一条正常任务。
       */
      expect({
        ok: result.ok,
        broken: result.output.includes('broken'),
        apart: result.output.includes('读不回来'),
      }).toEqual({
        ok: false,
        broken: true,
        apart: true,
      });
    });
  });
});

/**
 * **模型把嵌套那一格写成了 JSON 文本。**
 *
 * 这不是假想的形态，是产线上撞出来的：`automation_create` 连着三次拒掉同一条任务，
 * 三次的报错都是「「触发方式」必须是一个对象」——而模型自认为递的就是对象，于是它
 * 换了三种触发形态、换了键的顺序，一次都没有改到点子上。根因有两半，两半都要堵：
 *
 * 1. **schema 那一格从来没说过自己是对象**：它只有一个 `oneOf` 加一句描述。全仓所有
 *    别的对象参数都写着 `type: 'object'`，只有这一格没有——而一个没有 `type` 的
 *    属性，模型（以及沿途做 schema 转换的网关）拿它当字符串是完全讲得通的。
 * 2. **入参那一层不认 JSON 文本**：一段 `"{\"kind\":\"interval\",…}"` 与一个对象在
 *    这里的差别是**无损可还原**的，而拒掉它换来的是模型在原地打转。
 *
 * 数组那一档**还原之后照样拒**：一段 `"[…]"` 的文本会被 `JSON.parse` 还原成数组
 * （那一步只管把文本变回它本来的形状），而数组本身不是一个合法的触发形态——
 * "数组里有两个变体时算哪一个"没有无歧义的答案，替它猜就是猜。那一档因此只要求
 * 错误说得出收到的是什么、该改成什么。
 */
describe('嵌套那一格被写成了 JSON 文本', () => {
  const INTERVAL = { kind: 'interval', every: 5, unit: 'minutes' } as const;

  it('schema 里 trigger 那一格自己说得出它是个对象', () => {
    const trigger = AUTOMATION_CREATE_SCHEMA.properties.trigger as { readonly type?: unknown };

    expect(trigger.type).toBe('object');
  });

  it('trigger 递的是一段 JSON 文本：还原后建得成，落盘那份与直接递对象一字不差', async () => {
    const fx = await fixture();

    const asText = await fx.call('automation_create', {
      ...MINIMAL,
      taskId: 'as-text',
      trigger: JSON.stringify(INTERVAL),
    });
    const asObject = await fx.call('automation_create', {
      ...MINIMAL,
      taskId: 'as-object',
      trigger: { ...INTERVAL },
    });

    expect([asText.ok, asObject.ok]).toEqual([true, true]);
    expect((await fx.store.readTask('as-text'))?.trigger).toEqual(
      (await fx.store.readTask('as-object'))?.trigger,
    );
  });

  it('其余几格嵌套的东西同样收 JSON 文本，不是只给 trigger 开了后门', async () => {
    const fx = await fixture();

    const result = await fx.call('automation_create', {
      ...MINIMAL,
      taskId: 'nested-as-text',
      summon: JSON.stringify({ provider: 'expert-package', id: 'analyst' }),
      effectiveRange: JSON.stringify({ fromDate: '2026-09-01', untilDate: null }),
    });
    const stored = await fx.store.readTask('nested-as-text');

    expect(result.ok).toBe(true);
    expect({ summon: stored?.summon, range: stored?.effectiveRange }).toEqual({
      summon: { provider: 'expert-package', id: 'analyst' },
      range: { fromDate: '2026-09-01', untilDate: null },
    });
  });

  it('递的是一段不成 JSON 的文本：拒，且错误里回显收到的原文', async () => {
    const fx = await fixture();

    const result = await fx.call('automation_create', {
      ...MINIMAL,
      trigger: '每 5 分钟一次',
    });

    expect(result.ok).toBe(false);
    // 判据是**说得出收到的是什么**：只说"必须是一个对象"时，模型手里那段文本在它
    // 自己看来就是一个对象的意思，它会再递一次同样的东西。
    expect(result.output).toContain('每 5 分钟一次');
    expect(await fx.store.readTask(MINIMAL.taskId)).toBeNull();
  });

  it('递的是一个数组：拒，且错误说得出该改成一个对象', async () => {
    const fx = await fixture();

    const result = await fx.call('automation_create', {
      ...MINIMAL,
      trigger: [{ ...INTERVAL }],
    });

    expect(result.ok).toBe(false);
    // 断的是**回显那一段**，不是消息里出现过"数组"两个字：变异检验实测，把回显整个
    // 拿掉之后这一条仍然绿——因为末尾那句"不要写成数组"本来就含着它。判据于是挪到
    // 唯一有区分力的那一层：这条错说不说得出**收到的**是什么。
    expect(result.output).toContain('收到的是一个数组');
    expect(await fx.store.readTask(MINIMAL.taskId)).toBeNull();
  });
});

/**
 * **人拿编辑器写进任务目录的那一份。**
 *
 * 产线上的路径是这样走出来的：`automation_create` 一直建不成（上一节那条根因），
 * 用户于是照着已有的一份 calendar 任务手写了一份 interval 的——而 calendar 那一份
 * 里**没有 `anchorEpochMs` 可抄**，那一格只有间隔那一档才有。于是这份文档在
 * `automation_list` 里报「「起算时刻」必须是一个绝对时刻（epoch 毫秒），收到的是
 * undefined」，而他没有任何办法知道那个数该填什么。
 *
 * 判据不是"不报错了"，是**这条任务真的进得了调度**：读得回来、下一次触发算得出来。
 */
describe('手工写进任务目录的间隔任务', () => {
  it('没有相位锚点也读得回来，并且列得出下一次触发', async () => {
    const fx = await fixture();
    await fx.seed(
      'manual-interval.json',
      JSON.stringify({
        name: '手工写的那一份',
        enabled: true,
        prompt: '把昨天的进展汇总写进知识库。',
        workspaceId: 'ws-1',
        approvedMode: 'read-only',
        timeZone: HOST_TZ,
        trigger: { kind: 'interval', every: 5, unit: 'minutes' },
      }),
    );

    const result = await fx.call('automation_list', {});
    const stored = await fx.store.readTask('manual-interval');

    expect(result.ok).toBe(true);
    expect(stored?.trigger).toEqual({
      kind: 'interval',
      every: 5,
      unit: 'minutes',
      anchorEpochMs: 0,
    });
    expect(nextOf(stored)).toBe(T0 + 5 * 60_000);
  });
});
