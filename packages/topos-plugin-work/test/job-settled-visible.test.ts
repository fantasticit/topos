/**
 * **后台作业收场时，用户看得见它到底怎么结束的**（`topos-plugin-surface` D1 的 L0）。
 *
 * 在这之前，一个后台作业的整段执行在界面上只留下**任务行上一次状态翻转**：进行中 →
 * 失败。退出码没有、原因没有、输出没有。而这三样在代码里全都是现成的——`job.ts` 的
 * `settle()` 把 stdout+stderr 拼好、溢出到 blob、连同 `exitCode` 与 `reasonOf()` 算出来
 * 的那句话（「作业以退出码 2 结束」「作业超时，已被收走」「作业没能启动：…」）一起交给
 * `onFinished`，而 `jobSettlement` 只搬走其中三样，`output` 与 `exitCode` **当场丢弃**
 * （`settle.ts` 的注释明写「不写进工作项」，那是对的：工作项不该装一坨 stdout）。
 *
 * 剩下两样落在 `terminalReason` / `outputLocator` 上，而**那两个字段不在线上视图里**
 * （`publish.ts` 的 `workItemViewOf` 一个都不发），于是它们是**只写字段**——写进去了，
 * 没有任何人读得到。用户于是只知道「某个后台活失败了」，一个字的所以然都没有。
 *
 * 三条纪律：
 *
 *  1. **真的写回去了才发。** 被拒（树上没有这一项 / 已经是终态 / 存储炸了）时屏幕上
 *     不该多一张说它收场了的卡——那张卡会与账本说的话不一致。
 *  2. **卡上说得出退出码、原因与输出。** 这正是今天丢掉的那三样。
 *  3. **没有事件出口时照常写回。** 出口是组合根给的；不给的结果必须是「没人看」
 *     而不是「结局写不回去」。
 */
import { describe, expect, it } from 'vitest';

import type { AgentEvent } from '@topos/core';
import { PRESENTATION_FIELD } from '@topos/core/extension';

import { JOB_SETTLED_DISPLAY_TYPE } from '@/display';
import type { JobOutcome } from '@/job';
import { createWorkSettler } from '@/settle';
import type { WorkItem, WorkStore } from '@/types';

const WORK_ID = 'w-1' as WorkItem['id'];

const FAILED: JobOutcome = {
  workId: WORK_ID,
  status: 'failed',
  output: 'npm ERR! 找不到模块 lodash\nnpm ERR! 退出码 1',
  locator: 'blob:sha256-abc',
  exitCode: 2,
  reason: '作业以退出码 2 结束',
};

function itemAt(status: WorkItem['status']): WorkItem {
  return {
    id: WORK_ID,
    title: '装依赖',
    status,
    scope: 'session',
    assignee: { kind: 'job', command: 'npm install' },
  } as WorkItem;
}

interface Harness {
  readonly events: readonly AgentEvent[];
  readonly rejections: readonly unknown[];
  settleJob(outcome?: JobOutcome): Promise<unknown>;
}

/** 一份只回一条项的存储替身：本条测的是「收场之后发不发卡」，不是树怎么写。 */
function harness(options: { status?: WorkItem['status']; wired?: boolean } = {}): Harness {
  const events: AgentEvent[] = [];
  const rejections: unknown[] = [];
  const attempt = itemAt('in_progress');
  const store = {
    load: async () => [itemAt(options.status ?? 'in_progress')],
    apply: async () => ({ ok: true, cascaded: [] }),
  } as unknown as WorkStore;
  const settler = createWorkSettler({
    store,
    onRejected: (rejection) => rejections.push(rejection),
    ...(options.wired === false ? {} : { emit: (event: AgentEvent) => events.push(event) }),
  });
  return {
    events,
    rejections,
    settleJob: (outcome = FAILED) => settler.settleJob(attempt, outcome),
  };
}

function displayOf(events: readonly AgentEvent[]): Record<string, unknown> {
  const one = events.find(
    (event) => event.type === '$unknown' && event.unknownType === JOB_SETTLED_DISPLAY_TYPE,
  );
  if (one === undefined || one.type !== '$unknown') {
    throw new Error(
      `没有收到 ${JOB_SETTLED_DISPLAY_TYPE}；收到的是：${events.map((e) => e.type).join(', ')}`,
    );
  }
  return (one.payload as Record<string, unknown>)[PRESENTATION_FIELD] as Record<string, unknown>;
}

function fieldsOf(display: Record<string, unknown>): Record<string, unknown> {
  const blocks = display.blocks as readonly Record<string, unknown>[];
  const rows = (blocks.find((block) => block.kind === 'fields')?.fields ?? []) as readonly {
    key: string;
    value: unknown;
  }[];
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

describe('后台作业收场时转录里那张卡', () => {
  it('卡上带着退出码、原因与完整输出的落点——今天这三样全被丢掉', async () => {
    const made = harness();

    await made.settleJob();

    const display = displayOf(made.events);
    const fields = fieldsOf(display);
    expect(fields).toMatchObject({ 退出码: 2, 原因: '作业以退出码 2 结束' });
    // 完整输出超阈时溢出到了 blob，卡上要说得出去哪儿取——不然那份输出等于不存在。
    expect(String(fields.完整输出)).toContain('blob:sha256-abc');
  });

  it('作业自己的输出进正文块——「失败了」而不说它说了什么，等于什么都没说', async () => {
    const made = harness();

    await made.settleJob();

    const blocks = displayOf(made.events).blocks as readonly Record<string, unknown>[];
    expect(String(blocks.find((block) => block.kind === 'text')?.text)).toContain('找不到模块');
  });

  it('成功的作业也发一张——「跑完了」与「还在跑」在界面上必须分得开', async () => {
    const made = harness();

    await made.settleJob({ workId: WORK_ID, status: 'done', output: '装好了', exitCode: 0 });

    const display = displayOf(made.events);
    expect(fieldsOf(display)).toMatchObject({ 退出码: 0 });
    // 状态原样来自结局，界面不翻译插件自己的枚举。
    expect(display.state).toBeTypeOf('string');
  });

  it('结局写不回去时一张卡都不发——卡与账本说的话不一致比没有卡更糟', async () => {
    // 树上那一项已经是终态：`settle` 走幂等分支，一个操作都不发。
    const made = harness({ status: 'done' });

    await made.settleJob();

    expect(
      made.events.filter(
        (event) => event.type === '$unknown' && event.unknownType === JOB_SETTLED_DISPLAY_TYPE,
      ),
    ).toEqual([]);
  });

  it('组合根没给事件出口时照常写回——「没人看」不是「写不回去」', async () => {
    const made = harness({ wired: false });

    const outcome = (await made.settleJob()) as { kind: string };

    expect(outcome.kind).toBe('settled');
    expect(made.events).toEqual([]);
  });
});
