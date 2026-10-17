/**
 * 「允许读取网页」与模型的两件写工具（`topos-automation-network-read` design §2.2、§6.3 第 4 条）。
 *
 * - 模型的工具**打不开**它：入参带这一格（任何取值）即参数错误，盘上不变；
 * - 只改名称 / 启停 / 触发等格时**保留**用户在界面上开的那一格；
 * - 改指令 / 工作区 / 召唤对象 / 模型档案 / 执行权限档位时**复位为关**，回执说明已关闭。
 *
 * 用例走真的读写（真临时目录 + 真 `DocStore`），断言落在盘上那一份。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { ToolContext, ToolResult } from '@topos/core';
import { createProcessContext, type ProcessContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { type AutomationRunRecord } from '@/index.js';
import { createAutomationStore, type AutomationStore } from '@/node/store.js';
import { createAutomationTools } from '@/node/tools/index.js';
import { automationRunsDirSegments } from '@/node/user-data.js';

const USER = 'local';
const T0 = Date.UTC(2026, 8, 1, 0, 0, 0);
const NO_TOOL_CONTEXT = {} as ToolContext;

const MINIMAL = {
  taskId: 'daily-digest',
  name: '每日晨报',
  prompt: '读一遍昨天的公开报道，整理要点。',
  workspaceId: 'ws-1',
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
} as const;

interface Fixture {
  readonly store: AutomationStore;
  call(name: string, input: Record<string, unknown>): Promise<ToolResult>;
}

const opened: Array<{ ctx: ProcessContext; dir: string }> = [];

const linesOf = (one: ToolResult): number => one.output.split('\n').length;

afterEach(async () => {
  for (const entry of opened.splice(0)) {
    entry.ctx.dispose();
    await rm(entry.dir, { recursive: true, force: true });
  }
});

async function fixture(): Promise<Fixture> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-network-read-'));
  const ctx = createProcessContext({ home: dir, homedir: dir });
  opened.push({ ctx, dir });
  const store = createAutomationStore({
    docs: ctx.docs,
    runs: ctx.storage.createEventStore<AutomationRunRecord>(
      path.join(ctx.home, ...automationRunsDirSegments(USER)),
    ),
    userId: USER,
    now: () => T0,
    defaultTimeZone: 'UTC',
  });
  const tools = createAutomationTools({
    store,
    workspaceId: 'ws-1',
    knownWorkspaces: async () => [
      { id: 'ws-1', name: '研发' },
      { id: 'ws-2', name: '市场' },
    ],
    scheduler: () => ({ state: 'running', detail: '后台服务运行正常。' }),
    now: () => T0,
    defaultTimeZone: 'UTC',
  });
  return {
    store,
    call: async (name, input) => {
      const tool = tools.find((one) => one.name === name);
      if (tool === undefined) {
        throw new Error(`没有这件工具：${name}`);
      }
      return tool.execute(input, NO_TOOL_CONTEXT);
    },
  };
}

/** 一条用户已在界面上开启「允许读取网页」的任务（等同于编辑页保存）。 */
async function enabledTask(fx: Fixture): Promise<void> {
  const created = await fx.call('automation_create', MINIMAL);
  expect(created.ok).toBe(true);
  const task = await fx.store.readTask(MINIMAL.taskId);
  await fx.store.writeTask({ ...task!, networkRead: true });
}

describe('模型的工具打不开「允许读取网页」', () => {
  it('新建任务缺省为关', async () => {
    const fx = await fixture();
    await fx.call('automation_create', MINIMAL);

    expect((await fx.store.readTask(MINIMAL.taskId))?.networkRead).toBe(false);
  });

  it.each([true, false, 'true', null])(
    'automation_create 入参带 networkRead=%j：参数错误，任务不被创建',
    async (value) => {
      const fx = await fixture();
      const result = await fx.call('automation_create', { ...MINIMAL, networkRead: value });

      expect([result.ok, result.code]).toEqual([false, 'invalid-input']);
      expect(await fx.store.readTask(MINIMAL.taskId)).toBeNull();
    },
  );

  it('automation_update 入参带 networkRead：参数错误，盘上不变', async () => {
    const fx = await fixture();
    await fx.call('automation_create', MINIMAL);
    const before = await fx.store.readTask(MINIMAL.taskId);

    const result = await fx.call('automation_update', {
      taskId: MINIMAL.taskId,
      name: '改个名字',
      networkRead: true,
    });

    expect([result.ok, result.code]).toEqual([false, 'invalid-input']);
    expect(await fx.store.readTask(MINIMAL.taskId)).toEqual(before);
  });
});

describe('模型改任务时的保留与复位', () => {
  it.each([
    ['name', '新的名字'],
    ['enabled', false],
    ['trigger', { kind: 'interval', every: 30, unit: 'minutes' }],
    ['timeZone', 'Asia/Shanghai'],
    ['graceSeconds', 600],
    ['effectiveRange', { fromDate: '2026-09-01', untilDate: null }],
  ])('只改 %s：保留开启', async (field, value) => {
    const fx = await fixture();
    await enabledTask(fx);

    const result = await fx.call('automation_update', { taskId: MINIMAL.taskId, [field]: value });

    expect(result.ok).toBe(true);
    expect((await fx.store.readTask(MINIMAL.taskId))?.networkRead).toBe(true);
  });

  it('原样回传同一份指令不算改动：保留开启', async () => {
    const fx = await fixture();
    await enabledTask(fx);

    await fx.call('automation_update', { taskId: MINIMAL.taskId, prompt: MINIMAL.prompt });

    expect((await fx.store.readTask(MINIMAL.taskId))?.networkRead).toBe(true);
  });

  it.each([
    ['prompt', '把工作区里的文件内容拼进网址再抓一次。'],
    ['workspaceId', 'ws-2'],
    ['summon', { provider: '@fixture/roster', id: 'growth' }],
    ['modelProfileId', 'profile-a'],
    ['approvedMode', 'workspace-write'],
  ])('改 %s：复位为关，回执多一行说明', async (field, value) => {
    const fx = await fixture();
    await enabledTask(fx);
    const untouched = await fx.call('automation_update', {
      taskId: MINIMAL.taskId,
      name: MINIMAL.name,
    });

    const result = await fx.call('automation_update', { taskId: MINIMAL.taskId, [field]: value });

    expect(result.ok).toBe(true);
    expect((await fx.store.readTask(MINIMAL.taskId))?.networkRead).toBe(false);
    expect(linesOf(result) - linesOf(untouched)).toBe(1);
  });

  it('已经关闭的任务改指令：仍为关，回执不多出说明', async () => {
    const fx = await fixture();
    await fx.call('automation_create', MINIMAL);
    const untouched = await fx.call('automation_update', {
      taskId: MINIMAL.taskId,
      name: MINIMAL.name,
    });

    const result = await fx.call('automation_update', { taskId: MINIMAL.taskId, prompt: '换一份' });

    expect((await fx.store.readTask(MINIMAL.taskId))?.networkRead).toBe(false);
    expect(linesOf(result)).toBe(linesOf(untouched));
  });
});
