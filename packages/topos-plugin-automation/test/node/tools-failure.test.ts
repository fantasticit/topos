/**
 * 四件工具**失败时说的是哪一句**。
 *
 * ## 为什么这一层值得单独一份用例
 *
 * `ToolErrorCode` 不是给人读的日志级别，它决定模型的下一步：`invalid-input` 的意思是
 * "你递进来的参数不对，改了再试"，`read-failed` 的意思是"盘上那份东西读不回来，改参数
 * 没有用"，`write-failed` 的意思是"这台机器现在写不进去"。三者混成一个，模型就会把
 * 预算烧在一件注定失败的事上——而**每一次它都会得到同一条错，于是它会一直重试**。
 *
 * 此前这一整张翻译表零覆盖（`AUTOMATION_ERROR_TO_TOOL` 整个删掉，别的用例一条都不红）。
 *
 * ## 断言落在哪一层
 *
 * 措辞不进断言，进断言的是 `result.code`——那是模型（以及 core 的失败分类）真正据以
 * 分岔的那一格。唯一例外是写盘那一档额外钉一句"这不是参数的问题"：那条错的全部价值
 * 就在于它说得出"改参数没有用"，把它换成一句中性的「操作失败」，`code` 那一格照样对，
 * 而模型照样会去改参数。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { Tool, ToolContext, ToolErrorCode, ToolResult } from '@topos/core';
import { createProcessContext, type ProcessContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import {
  AUTOMATION_ERROR_CODES,
  AutomationError,
  type AutomationErrorCode,
  type AutomationRunRecord,
} from '@/index.js';
import { createAutomationStore, type AutomationStore } from '@/node/store.js';
import { createAutomationTools } from '@/node/tools/index.js';
import { automationRunsDirSegments, automationTaskDirSegments } from '@/node/user-data.js';

const USER = 'local';
const T0 = Date.UTC(2026, 8, 1, 0, 0, 0);
const HOST_TZ = 'UTC';

const NO_TOOL_CONTEXT = {} as ToolContext;

const MINIMAL = {
  taskId: 'daily-digest',
  name: '每日晨报',
  prompt: '读一遍昨天的提交，把要点写进知识库。',
  workspaceId: 'ws-1',
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
} as const;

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

interface Fixture {
  readonly store: AutomationStore;
  call(name: string, input: Record<string, unknown>): Promise<ToolResult>;
  /** 手工往任务目录里放一份文件——模拟的就是用户拿编辑器写坏的那一下。 */
  seed(name: string, contents: string): Promise<void>;
}

async function fixture(): Promise<Fixture> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-failure-'));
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
  const toolOf = (name: string): Tool => {
    const tool = createAutomationTools({
      store,
      workspaceId: 'ws-1',
      knownWorkspaces: async () => [{ id: 'ws-1', name: '研发' }],
      scheduler: () => ({ state: 'running', detail: '后台服务运行正常。' }),
      now: () => T0,
      defaultTimeZone: HOST_TZ,
    }).find((one) => one.name === name);
    if (tool === undefined) {
      throw new Error(`没有这件工具：${name}`);
    }
    return tool;
  };
  return {
    store,
    call: (name, input) => toolOf(name).execute(input, NO_TOOL_CONTEXT),
    seed: async (name, contents) => {
      await mkdir(taskDir, { recursive: true });
      await writeFile(path.join(taskDir, name), contents, 'utf8');
    },
  };
}

/**
 * 本包那三档错各自该翻成哪一个工具失败码。
 *
 * 类型写成 `Record<AutomationErrorCode, ToolErrorCode>`：往 `AUTOMATION_ERROR_CODES`
 * 加第四档时，**这里与实现那张表同时变成编译错误**——那正是"闭集"两个字的全部含义。
 */
const EXPECTED: Readonly<Record<AutomationErrorCode, ToolErrorCode>> = {
  AUTOMATION_TASK_CORRUPT: 'read-failed',
  AUTOMATION_TASK_INVALID: 'invalid-input',
  AUTOMATION_RUN_CORRUPT: 'read-failed',
};

describe('本包那三档错翻成工具失败码', () => {
  it('翻译表覆盖的正是那个闭集，不多不少', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual([...AUTOMATION_ERROR_CODES].sort());
  });

  /*
   * **走 `automation_list` 这条路，是因为它的缺省档是 `read-failed`。**
   *
   * 建与改那两条路的缺省档是 `invalid-input`，于是"表里查到的"与"退回缺省的"在两档上
   * 撞车，删掉表里任意一行都能蒙对。这条路上三档全都与缺省分得开：少一行，那一格就变成
   * `undefined`，当场红。
   */
  it.each([...AUTOMATION_ERROR_CODES])('%s 有自己的一档，不退回调用点的缺省', async (code) => {
    const fx = await fixture();
    fx.store.scanTasks = () => Promise.reject(new AutomationError(code, '这一档的措辞不进断言。'));

    const result = await fx.call('automation_list', {});

    expect({ ok: result.ok, code: result.code }).toEqual({ ok: false, code: EXPECTED[code] });
  });
});

describe('盘上那份文档坏了：说的是"改文件"，不是"改参数"', () => {
  /*
   * 现场：用户拿编辑器把 `daily-digest.json` 改坏了，然后跟模型说"把晨报改成十点"。
   * `readTask` 对着坏文档抛 CORRUPT。这一档翻成 `invalid-input` 的话，模型读到的是
   * 「请修正参数后重试」——它会把时刻从 9 改成 10 再试一遍，再失败一遍，而真正要做的
   * 是把"这个文件坏了、位置在哪"转告用户。
   */
  it('改一条坏文档：read-failed，不是 invalid-input', async () => {
    const fx = await fixture();
    await fx.seed('daily-digest.json', '{ 这不是 JSON');

    const result = await fx.call('automation_update', {
      taskId: 'daily-digest',
      trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 10, minute: 0 } },
    });

    expect({ ok: result.ok, code: result.code }).toEqual({ ok: false, code: 'read-failed' });
  });

  /*
   * 建一条同名的也走 `readTask`（重名检查那一下）。这一条与上一条是同一张表的同一行，
   * 但**它是模型在上一条之后最可能走的下一步**：清单里没有它，模型自然去建一条。
   */
  it('建一条与坏文档同名的：同样是 read-failed，且什么都没覆盖', async () => {
    const fx = await fixture();
    await fx.seed('daily-digest.json', '{ 这不是 JSON');

    const result = await fx.call('automation_create', MINIMAL);
    const scan = await fx.store.scanTasks();

    expect({
      ok: result.ok,
      code: result.code,
      good: scan.tasks.length,
      broken: scan.failures.length,
    }).toEqual({ ok: false, code: 'read-failed', good: 0, broken: 1 });
  });
});

describe('写不进盘：说的是"这台机器写不了"，不是"你的参数错了"', () => {
  const refuseWrite = (store: AutomationStore): void => {
    const reject = () =>
      Promise.reject<never>(new Error("EROFS: read-only file system, open 'daily-digest.json'"));
    store.createTask = reject;
    store.updateTask = reject;
  };

  /*
   * **判据不能停在 `ok: false`**：写盘失败此前落在 `failureOf` 的缺省档 `invalid-input`
   * 上，那句话是「请修正参数后重试」。参数一个字都没错，磁盘满了。模型对着一条它改不动的
   * 东西反复改、反复重试，而用户始终不知道自己该去清磁盘。
   *
   * 于是两格一起断：`code` 那一格钉分类（core 的失败分类按它走），`says` 那一格钉这条错
   * 说不说得出"改参数没有用"——把消息换成一句中性的「操作失败」，`code` 照样对。
   */
  it('创建时写盘失败：write-failed，且明说改参数没有用', async () => {
    const fx = await fixture();
    refuseWrite(fx.store);

    const result = await fx.call('automation_create', MINIMAL);

    expect({
      ok: result.ok,
      code: result.code,
      says: result.output.includes('不是参数的问题'),
    }).toEqual({ ok: false, code: 'write-failed', says: true });
  });

  /**
   * **删也是一次写。**
   *
   * 这一处漏了很久：`deleteTask` 的 IO 失败（EACCES、只读文件系统）落在 `failureOf` 的
   * 缺省档上，模型读到「请修正参数后重试」——而它递进来的那个标识没有任何问题，
   * 改多少遍都还是删不掉。而删除这条路的用户意图往往最急（那份文档正在坏着）。
   */
  it('删除时删盘失败：同样是 write-failed，不报成参数错', async () => {
    const fx = await fixture();
    await fx.call('automation_create', MINIMAL);
    fx.store.deleteTask = () =>
      Promise.reject(new Error("EACCES: permission denied, unlink 'daily-digest.json'"));

    const result = await fx.call('automation_delete', { taskId: 'daily-digest' });

    expect({
      ok: result.ok,
      code: result.code,
      says: result.output.includes('不是参数的问题'),
    }).toEqual({ ok: false, code: 'write-failed', says: true });
  });

  it('修改时写盘失败：同样是 write-failed', async () => {
    const fx = await fixture();
    await fx.call('automation_create', MINIMAL);
    refuseWrite(fx.store);

    const result = await fx.call('automation_update', { taskId: 'daily-digest', enabled: true });

    expect({ ok: result.ok, code: result.code }).toEqual({ ok: false, code: 'write-failed' });
  });

  /*
   * **落盘层自己判出来的"这份存不进去"仍然是参数错。** 那条错带着是哪一格不合法，
   * 把它一并套进写盘失败的壳里，等于用一句关于磁盘的断言盖掉一句说得出下一步的话。
   */
  it('落盘层判出来的不合法仍然是 invalid-input，没有被写盘那一档吞掉', async () => {
    const fx = await fixture();
    fx.store.createTask = () =>
      Promise.reject(
        new AutomationError('AUTOMATION_TASK_INVALID', '「名称」必须是一段非空文本。'),
      );

    const result = await fx.call('automation_create', MINIMAL);

    expect({ ok: result.ok, code: result.code }).toEqual({ ok: false, code: 'invalid-input' });
  });
});
