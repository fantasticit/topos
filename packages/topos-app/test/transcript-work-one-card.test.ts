/**
 * **同一件事在转录里只准有一张卡。**
 *
 * 用户实测：屏幕上同一项工作出现两张卡，一张写着「进行中」、另一张写着「已完成」。
 * 来源是两条各画各的投影：
 *
 *  - `transcript-work.ts` 按 `work.delta` 给**每一项**建 `task-<workId>` 行；
 *  - `transcript-member.ts` 按 `member.*` 给成员那一次执行建 `member::<成员名>::<workId>` 行。
 *
 * 一条派给成员的工作项**两边都命中**，而两边的状态来自不同的事件、更新时机不同步
 * （工作项树报 `in_progress`，成员报告报 `completed`），于是两张卡各说各的。
 *
 * 判据与面板那一侧逐字同一套（`active-dock.ts` 的 `ASSIGNEE_KINDS`）：按 `assignee`
 * 分流，两套键都认（`topos.team.member` / 裸 `member`、`topos.subagent` / 裸 `subagent`）。
 *
 * **不许误伤 `self` / `job` / `user`**：那三档没有别的卡代表它们，砍掉就是让它们
 * 从转录里消失。
 */
import { describe, expect, it } from 'vitest';

import { applyFrame, emptyTranscript, type GuiRow } from '@/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

function event(seq: number, body: Record<string, unknown>): ServerFrame {
  return { v: 1, runId: 'r1', seq, ts: seq, kind: 'event', event: body } as never;
}

function feed(frames: readonly ServerFrame[]): readonly GuiRow[] {
  return frames.reduce(applyFrame, emptyTranscript()).rows;
}

/** 线上一条派给团队成员的工作项：`assignee` 是派发键，成员名不在树上。 */
function memberItem(status: string): Record<string, unknown> {
  return {
    id: 'wi-9f3c21',
    title: '把协议闸门核一遍',
    status,
    scope: 'session',
    assignee: 'topos.team.member',
  };
}

/**
 * 真实形状的一段帧序：工作项树先说「有这么一项、派给成员了」，团队那一侧随即
 * 报「阿岚起来了」，最后成员报告收场——而工作项树这一刻**还停在 `in_progress`**
 * （两个来源本来就不同步，这正是屏幕上两张卡说法打架的那一幕）。
 */
const MEMBER_RUN: readonly ServerFrame[] = [
  event(1, { type: 'work.delta', added: [memberItem('in_progress')] }),
  event(2, {
    type: 'member.started',
    member: '阿岚',
    workItemId: 'wi-9f3c21',
    expert: 'researcher',
    task: '把协议闸门核一遍',
  }),
  event(3, {
    type: 'member.report',
    member: '阿岚',
    workItemId: 'wi-9f3c21',
    status: 'completed',
    summary: '三处闸门都对得上',
  }),
];

describe('派给成员 / 子代理的工作项在转录里只出一张卡', () => {
  it('成员项不再另建任务行——那一项由成员卡承担', () => {
    const rows = feed(MEMBER_RUN);
    const forWork = rows.filter((row) => row.kind === 'task' || row.kind === 'member');

    expect(forWork).toHaveLength(1);
    expect(forWork[0]?.kind).toBe('member');
  });

  it('那一张卡的状态跟着更新，不停在开始那一刻', () => {
    const rows = feed(MEMBER_RUN);
    const card = rows.find((row) => row.kind === 'member');

    expect([card?.status, card?.frozen]).toEqual(['completed', true]);
  });

  /**
   * **两张卡说法打架的那一幕本身**：树上停在 `in_progress`、成员已经 `completed`。
   * 只要两行同时存在，屏幕上就是一个进行中、一个已结束。
   */
  it('不会出现「一个进行中、一个已结束」的两行', () => {
    const rows = feed(MEMBER_RUN);
    const statuses = rows
      .filter((row) => row.kind === 'task' || row.kind === 'member')
      .map((row) => row.status);

    expect(new Set(statuses).size).toBe(1);
  });

  it('裸值 `member`（改造前落盘的老项）同样不另建任务行', () => {
    const rows = feed([
      event(1, {
        type: 'work.delta',
        added: [{ ...memberItem('in_progress'), assignee: 'member' }],
      }),
    ]);

    expect(rows.filter((row) => row.kind === 'task')).toHaveLength(0);
  });

  it('子代理项两套键都不另建任务行——子代理卡代表它', () => {
    const rows = feed([
      event(1, {
        type: 'work.delta',
        added: [
          { id: 'sa1', title: '查端点定价', status: 'in_progress', assignee: 'topos.subagent' },
          { id: 'sa2', title: '复核数据来源', status: 'in_progress', assignee: 'subagent' },
        ],
      }),
    ]);

    expect(rows.filter((row) => row.kind === 'task')).toHaveLength(0);
  });

  /**
   * **误伤检查**：这三档没有第二张卡代表它们，砍掉就是让它们从转录里整个消失。
   * 缺席 `assignee` 的老项同样照旧——认不出的一律留着（fail open 在这里才是对的：
   * 少一张卡是丢信息，多一张卡只是重复）。
   */
  it('self / job / user 与没有执行者的项照旧各有自己的任务行', () => {
    const rows = feed([
      event(1, {
        type: 'work.delta',
        added: [
          { id: 'w1', title: '记一笔', status: 'in_progress', assignee: 'self' },
          { id: 'w2', title: '跑构建', status: 'in_progress', assignee: 'job' },
          { id: 'w3', title: '等你点头', status: 'blocked', assignee: 'user' },
          { id: 'w4', title: '老项没写执行者', status: 'in_progress' },
        ],
      }),
    ]);

    expect(rows.filter((row) => row.kind === 'task').map((row) => row.id)).toEqual([
      'task-w1',
      'task-w2',
      'task-w3',
      'task-w4',
    ]);
  });

  /**
   * **`changed` 那一支同样得判**：一项建出来时是 `self`，随后被指派给成员——
   * 只判 `added` 的话，那一行会一直留在屏幕上，与成员卡并排。
   */
  it('由 self 改派给成员时，原来那一行要撤掉', () => {
    const rows = feed([
      event(1, {
        type: 'work.delta',
        added: [{ id: 'wi-9f3c21', title: '把协议闸门核一遍', status: 'todo', assignee: 'self' }],
      }),
      event(2, { type: 'work.delta', changed: [memberItem('in_progress')] }),
    ]);

    expect(rows.filter((row) => row.kind === 'task')).toHaveLength(0);
  });
});

/**
 * **少一张卡不许把标题一起弄丢。**
 *
 * 工具卡的摘要按工作项标识回查标题（`tool-input.ts` 的 `named`），**查不到就退回
 * 标识**。任务行一撤，只认 `task-` 的那份回查当场落空，屏幕上出现
 * 「wi-9f3c21 → 已完成」——一行里没有一个字是给用户的，而这正是本仓已经修过两次的
 * 那个毛病（`rules/user-facing-copy.md`）。代表这一项的行还在，回查就得认得出它。
 */
describe('工具摘要仍然查得到标题', () => {
  it('成员项的 work_update 摘要摆的是标题，不是那串标识', () => {
    const rows = feed([
      ...MEMBER_RUN.slice(0, 2),
      event(3, {
        type: 'tool.started',
        callId: 'c1',
        name: 'work_update',
        input: { id: 'wi-9f3c21', status: 'done' },
      }),
    ]);
    const summary = rows.find((row) => row.kind === 'tool')?.summary ?? '';

    expect(summary.includes('wi-9f3c21')).toBe(false);
    expect(summary.includes('把协议闸门核一遍')).toBe(true);
  });

  it('子代理项同理——它的工作项标识就是它自己的标识', () => {
    const rows = feed([
      event(1, { type: 'subagent.started', id: 'sa1', expert: 'researcher', task: '查端点定价' }),
      event(2, {
        type: 'tool.started',
        callId: 'c1',
        name: 'work_update',
        input: { id: 'sa1', status: 'done' },
      }),
    ]);
    const summary = rows.find((row) => row.kind === 'tool')?.summary ?? '';

    expect(summary.includes('查端点定价')).toBe(true);
  });
});
