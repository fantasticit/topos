/**
 * `automation_list` 的**截断**。
 *
 * ## 为什么这件事要有实现，而不只是"多几行而已"
 *
 * 这条回执是**原样进模型上下文**的，一条任务占四行，而一台机器上的任务条数没有任何
 * 结构性上界（每五分钟一条的巡检、每天一条的日报、每周一条的周报，用两年就是三位数）。
 * 不截断，一次 `automation_list` 就能把整轮对话的预算吃光；更要命的是回执**末尾**那两样
 * ——读不回来的几份、后台服务此刻的状态——会被挤到模型读不到的地方，而后者正是这块
 * 能力最坏的失败方式（任务建好了、没有任何东西会执行它）唯一说得出口的地方。
 *
 * ## 但截断而不说，比不截断更坏
 *
 * 模型会把这一页当成全部：用户问"我那条周报还在吗"，它答"没有这条任务"，然后去建一条
 * 同名的——那一次会被重名检查挡下，而用户读到的是两句互相矛盾的话。所以本文件的判据
 * 不是"列了几条"，是**这条回执说不说得出「一共多少条、这里是哪几条、剩下的怎么看」**。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { Tool, ToolContext, ToolResult } from '@topos/core';
import { createProcessContext, type ProcessContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { automationRunsDirSegments, type AutomationRunRecord } from '@/index.js';
import { createAutomationStore, type AutomationStore } from '@/node/store.js';
import { createAutomationTools } from '@/node/tools/index.js';
import { AUTOMATION_LIST_PAGE_SIZE } from '@/node/tools/schema.js';
import type { AutomationSchedulerStatus } from '@/node/wiring.js';

const USER = 'local';
const T0 = Date.UTC(2026, 8, 1, 0, 0, 0);
const HOST_TZ = 'UTC';

const NO_TOOL_CONTEXT = {} as ToolContext;

/** 探针答不上来的那一档。**它必须活到回执末尾**，截断不许把它挤掉。 */
const SILENT: AutomationSchedulerStatus = {
  state: 'unhealthy',
  detail: '这一档的说法由探针给，回执只负责原样转达。',
};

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
  list(input?: Record<string, unknown>): Promise<ToolResult>;
  /** 建 n 条任务，标识是 `t01` … `tNN`（补零是为了让盘上的枚举顺序稳定）。 */
  fill(count: number): Promise<void>;
}

async function fixture(): Promise<Fixture> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-list-'));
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
  const toolOf = (name: string): Tool => {
    const tool = createAutomationTools({
      store,
      workspaceId: 'ws-1',
      scheduler: () => SILENT,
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
    list: (input = {}) => toolOf('automation_list').execute(input, NO_TOOL_CONTEXT),
    fill: async (count) => {
      const create = toolOf('automation_create');
      for (let index = 1; index <= count; index += 1) {
        const taskId = `t${String(index).padStart(2, '0')}`;
        await create.execute(
          {
            taskId,
            name: `第 ${index} 条`,
            prompt: '跑一下，把结果写进知识库。',
            workspaceId: 'ws-1',
            trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
          },
          NO_TOOL_CONTEXT,
        );
      }
    },
  };
}

/** 回执里真正被列出来的那些标识。抓的是任务那一行的行首，不是"文本里出现过"。 */
function listedIdsOf(output: string): readonly string[] {
  return output
    .split('\n')
    .map((line) => /^- (t\d+)｜/.exec(line)?.[1])
    .filter((id): id is string => id !== undefined);
}

const TOTAL = AUTOMATION_LIST_PAGE_SIZE + 5;

describe('automation_list 的截断', () => {
  it('条数不超过一页时，一条都不少，也不提"还有"', async () => {
    const fx = await fixture();
    await fx.fill(3);

    const result = await fx.list();

    expect({
      ok: result.ok,
      listed: listedIdsOf(result.output).length,
      mentionsRest: result.output.includes('还有'),
    }).toEqual({ ok: true, listed: 3, mentionsRest: false });
  });

  /*
   * **三格分别钉三件事**，它们是"截断说出口"这条要求的三个必要成分：
   *
   *  - `listed`：真的只列了一页（去掉切片 → 25 条全进来 → 红）；
   *  - `total` / `rest`：说得出一共多少条、还剩多少条（切了但不说 → 红）；
   *  - `resume`：说得出下一次该把 offset 设成多少（不给续取办法，"剩下的怎么看"就是
   *    一句空话——模型只会把这一页当成全部）。
   */
  it('超过一页时只列一页，并说清一共多少条、还剩多少、下一次从哪儿接着取', async () => {
    const fx = await fixture();
    await fx.fill(TOTAL);

    const result = await fx.list();
    const [headline] = result.output.split('\n');

    expect({
      ok: result.ok,
      listed: listedIdsOf(result.output).length,
      total: headline?.includes(String(TOTAL)),
      rest: headline?.includes(`还有 ${TOTAL - AUTOMATION_LIST_PAGE_SIZE} 条`),
      resume: headline?.includes(`offset 设为 ${AUTOMATION_LIST_PAGE_SIZE}`),
    }).toEqual({
      ok: true,
      listed: AUTOMATION_LIST_PAGE_SIZE,
      total: true,
      rest: true,
      resume: true,
    });
  });

  /*
   * **续取真的取得到剩下的那些**：回执里那句"把 offset 设为 20"若指向一条取不出东西的
   * 路，它比不写更坏——模型照做一次、拿到同一页，然后认定后面没有了。
   *
   * 判据是两页**不重不漏地拼回全集**：只断第二页非空的话，一个"offset 被静默忽略"的
   * 实现照样绿（它会把第一页原样再给一次）。
   */
  it('按它说的 offset 再取一次，两页不重不漏地拼回全部', async () => {
    const fx = await fixture();
    await fx.fill(TOTAL);

    const first = listedIdsOf((await fx.list()).output);
    const second = await fx.list({ offset: AUTOMATION_LIST_PAGE_SIZE });
    const rest = listedIdsOf(second.output);

    expect({
      union: new Set([...first, ...rest]).size,
      overlap: rest.filter((id) => first.includes(id)),
      tail: second.output.includes('后面没有了'),
    }).toEqual({ union: TOTAL, overlap: [], tail: true });
  });

  /*
   * 截断把回执**变长的那一头**砍掉了，而末尾那两样正是不能被砍掉的：后台服务此刻的
   * 状态是"这条任务到底会不会被执行"唯一的出处。把它排在任务清单前面能省事，但那样
   * 一来分页越深它离答案越远——所以它排在最后，而这条用例守的是它还在。
   */
  it('截断之后，后台服务那一段仍然在回执里', async () => {
    const fx = await fixture();
    await fx.fill(TOTAL);

    const result = await fx.list();

    expect(result.output.includes(SILENT.detail)).toBe(true);
  });

  /*
   * offset 越过最后一条：这不是一次失败（参数本身合法），但**绝不能只回一句"没有任何
   * 定时任务"**——那正是"从一次分页里长出一个关于用户机器的结论"。这条回执必须同时
   * 说出总数与该改成什么。
   */
  it('offset 越过最后一条：不谎报成"一条都没有"，并给出该用的取值范围', async () => {
    const fx = await fixture();
    await fx.fill(3);

    const result = await fx.list({ offset: 99 });

    expect({
      ok: result.ok,
      listed: listedIdsOf(result.output).length,
      denies: result.output.includes('当前没有任何定时任务'),
      total: result.output.includes('共 3 条'),
      range: result.output.includes('0 到 2'),
    }).toEqual({ ok: true, listed: 0, denies: false, total: true, range: true });
  });

  /*
   * **给了一个不合法的 offset 当场拒，不静默归零。** 归零之后模型以为自己翻到了第 N 页，
   * 读到的却是第一页——两页内容不同，而它会认定后面的都看过了。
   */
  it.each([-1, 1.5, 'twenty', null])('offset 是 %p 时当场拒，不静默当成 0', async (offset) => {
    const fx = await fixture();
    await fx.fill(3);

    const result = await fx.list({ offset });

    // `null` 那一档是例外：JSON 里"这一格不给"只能写成 null，它就是缺省的意思。
    const expected =
      offset === null
        ? { ok: true, code: undefined, listed: 3 }
        : { ok: false, code: 'invalid-input', listed: 0 };
    expect({
      ok: result.ok,
      code: result.code,
      listed: listedIdsOf(result.output).length,
    }).toEqual(expected);
  });
});
