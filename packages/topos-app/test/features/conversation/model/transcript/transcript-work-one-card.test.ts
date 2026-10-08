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

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import type { ServerFrame } from '@topos/core/protocol';
import { unknownAgentEvent } from '@topos/core/protocol';
import { WORK_DELTA_EVENT } from '@topos/plugin-work/wire';

function event(seq: number, body: object): ServerFrame {
  return { v: 2, runId: 'r1', seq, ts: seq, kind: 'event', event: body } as never;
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
  event(
    1,
    unknownAgentEvent(WORK_DELTA_EVENT, {
      type: WORK_DELTA_EVENT,
      added: [memberItem('in_progress')],
    }),
  ),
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
      event(
        1,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          added: [{ ...memberItem('in_progress'), assignee: 'member' }],
        }),
      ),
      event(2, {
        type: 'member.started',
        member: '阿岚',
        workItemId: 'wi-9f3c21',
        expert: 'researcher',
        task: '把协议闸门核一遍',
      }),
    ]);

    expect(rows.filter((row) => row.kind === 'task')).toHaveLength(0);
  });

  it('子代理项两套键都不另建任务行——子代理卡代表它', () => {
    const rows = feed([
      event(
        1,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          added: [
            { id: 'sa1', title: '查端点定价', status: 'in_progress', assignee: 'topos.subagent' },
            { id: 'sa2', title: '复核数据来源', status: 'in_progress', assignee: 'subagent' },
          ],
        }),
      ),
      event(2, { type: 'subagent.started', id: 'sa1', expert: 'researcher', task: '查端点定价' }),
      event(3, { type: 'subagent.started', id: 'sa2', expert: 'auditor', task: '复核数据来源' }),
    ]);

    expect(rows.filter((row) => row.kind === 'task')).toHaveLength(0);
  });

  /**
   * **卡先到、工作项帧后到**：续传与基线对齐时这个次序天天发生。那一刻卡已经在屏幕上，
   * 再按同一项建一条任务行就是当场多出一张卡——这一支由 `representedByOwnCard` 挡着，
   * 与上面那条"卡后到再撤行"是同一条规矩的两个方向。
   */
  it('卡已经在了，后到的工作项帧不再另建任务行', () => {
    const rows = feed([
      event(1, { type: 'subagent.started', id: 'sa1', expert: 'researcher', task: '查端点定价' }),
      event(
        2,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          added: [
            { id: 'sa1', title: '查端点定价', status: 'in_progress', assignee: 'topos.subagent' },
          ],
        }),
      ),
    ]);

    expect(rows.filter((row) => row.kind === 'task')).toHaveLength(0);
  });

  /**
   * **裸值那一半只有这个方向守得住，上面两条守不住。**
   *
   * 「工作项帧先到、卡后到」那个次序里，任务行是被 `withoutTaskRowOf` 撤掉的，
   * 而那个函数**只看工作项标识、压根不读 `assignee`**——于是把 `REPRESENTED_BY_OWN_CARD`
   * 里的裸值 `member` / `subagent` 两个键删掉，上面那两条名字里写着「裸值」「两套键」的
   * 用例照样全绿（实测：全包 1901 条一条不红）。名字还在，守的东西已经没了。
   *
   * **卡先到**这个方向不一样：那一刻还没有任何任务行可撤，`withoutTaskRowOf` 是空转，
   * 能不能挡住重复只剩 `representedByOwnCard` 这一条路，而它认不认这一项**只取决于
   * 那张键表**。所以裸值那条不变量的唯一守护者，是下面这两条。
   *
   * 两个键各来一条而不是合成一条：合起来只需删一个键就红，剩下那个键仍然是零守护。
   */
  it('裸值 `member`：卡先到时，后到的工作项帧不另建任务行', () => {
    const rows = feed([
      event(1, {
        type: 'member.started',
        member: '阿岚',
        workItemId: 'wi-9f3c21',
        expert: 'researcher',
        task: '把协议闸门核一遍',
      }),
      event(
        2,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          added: [{ ...memberItem('in_progress'), assignee: 'member' }],
        }),
      ),
    ]);

    expect(rows.filter((row) => row.kind === 'task')).toHaveLength(0);
  });

  it('裸值 `subagent`：卡先到时，后到的工作项帧不另建任务行', () => {
    const rows = feed([
      event(1, { type: 'subagent.started', id: 'sa2', expert: 'auditor', task: '复核数据来源' }),
      event(
        2,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          added: [
            { id: 'sa2', title: '复核数据来源', status: 'in_progress', assignee: 'subagent' },
          ],
        }),
      ),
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
      event(
        1,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          added: [
            { id: 'w1', title: '记一笔', status: 'in_progress', assignee: 'self' },
            { id: 'w2', title: '跑构建', status: 'in_progress', assignee: 'job' },
            { id: 'w3', title: '等你点头', status: 'blocked', assignee: 'user' },
            { id: 'w4', title: '老项没写执行者', status: 'in_progress' },
          ],
        }),
      ),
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
  it('成员卡已经在时，一项由 self 改派给成员，原来那一行要撤掉', () => {
    const rows = feed([
      event(1, {
        type: 'member.started',
        member: '阿岚',
        workItemId: 'wi-9f3c21',
        expert: 'researcher',
        task: '把协议闸门核一遍',
      }),
      event(
        2,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          added: [{ id: 'wi-9f3c21', title: '把协议闸门核一遍', status: 'todo', assignee: 'self' }],
        }),
      ),
      event(
        3,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          changed: [memberItem('in_progress')],
        }),
      ),
    ]);

    expect(rows.filter((row) => row.kind === 'task')).toHaveLength(0);
  });
});

/**
 * **另一半：那张卡还没到（或永远不会到）的时候，这一项仍然要在对话记录里。**
 *
 * `member.started` / `subagent.started` 是**执行真的起来了**才发的——一条卡在前置
 * 依赖上的成员项等不到它，可能一整轮都等不到。此前"要不要另建任务行"只看 `assignee`，
 * 于是这种项两头落空：任务行被撤、成员卡从不到场，它从对话记录里整个消失（实测：喂一帧
 * `status: 'blocked'` 的成员项，`rows` 零行）。
 *
 * 顺带塌掉的还有活跃条目浮坞：面板给没有转录行的项拼 `task-<id>` 当锚点，点过去落到
 * 降级链最后一档，屏幕上说「该条目不在当前对话记录中」——而它就在当前会话里。
 */
describe('自己的卡还没到时，这一项仍然由任务行代表', () => {
  /** 卡在前置依赖上的成员项：树上有、`member.started` 永远不发。 */
  function blockedMemberItem(): Record<string, unknown> {
    return {
      id: 'wi-blocked',
      title: '写第二稿',
      status: 'blocked',
      scope: 'session',
      assignee: 'topos.team.member',
      dependsOn: ['wi-dep'],
      blocked: { kind: 'awaiting-dependency', ref: 'wi-dep' },
    };
  }

  it('卡在依赖上的成员项有一行，不是零行', () => {
    const rows = feed([
      event(
        1,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          added: [blockedMemberItem()],
        }),
      ),
    ]);

    expect(rows.map((row) => [row.kind, row.id])).toEqual([['task', 'task-wi-blocked']]);
  });

  it('那一行带着受阻的判据，用户看得出它为什么不动、在等谁', () => {
    const rows = feed([
      event(
        1,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          added: [blockedMemberItem()],
        }),
      ),
    ]);

    expect([rows[0]?.status, rows[0]?.blockedKind, rows[0]?.blockedRef]).toEqual([
      'blocked',
      'awaiting-dependency',
      'wi-dep',
    ]);
  });

  /**
   * **判「有没有卡」时不许把它自己那条任务行算成卡**，否则第二帧就是自噬：第一帧建出
   * 任务行，第二帧看见"已经有一行代表它了"，于是把那一行撤掉——一条受阻的项每收到一次
   * 更新就闪一下，然后彻底消失。而 `changed` 对同一项反复到达是常态（状态、标题、
   * 依赖任何一处变动都会重发）。
   */
  it('同一项再来一帧不会把已经建出来的那一行反噬掉', () => {
    const rows = feed([
      event(
        1,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          added: [blockedMemberItem()],
        }),
      ),
      event(
        2,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          changed: [{ ...blockedMemberItem(), title: '撰写第二稿（改）' }],
        }),
      ),
    ]);

    expect(rows.map((row) => [row.id, row.preview])).toEqual([
      ['task-wi-blocked', '撰写第二稿（改）'],
    ]);
  });

  it('子代理那一档同理——起手帧没来之前，它不许从记录里消失', () => {
    const rows = feed([
      event(
        1,
        unknownAgentEvent(WORK_DELTA_EVENT, {
          type: WORK_DELTA_EVENT,
          added: [{ id: 'sa9', title: '查端点定价', status: 'todo', assignee: 'topos.subagent' }],
        }),
      ),
    ]);

    expect(rows.map((row) => row.id)).toEqual(['task-sa9']);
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
