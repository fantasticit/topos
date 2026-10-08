/**
 * **「谁在干这件事」协议发过来了，界面不许扔掉。**
 *
 * `WorkItemView.assignee` 是一个不透明分类（`self` / `job` / `subagent` / `member` /
 * `user`，见 `protocol/work.ts`）。`taskRowOf` 此前只挑了标题与状态，把它连同
 * `parentId`、`blocked` 一起丢了。后果是：**一条正在后台跑的作业，和一条 agent 自己
 * 顺手记下的清单项，在屏幕上长得一模一样**——用户没有任何办法看出"有东西在背后跑着"，
 * 而那恰恰是他最需要知道的一类状态。
 *
 * 受阻同理：`blocked.kind === 'awaiting-user'` 说的是"它在等你"，而界面上此前只是
 * 一个灰掉的"受阻"，没有任何东西说得出等的是谁。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { TaskListCard } from '@/features/conversation/ui/transcript/TaskListCard.js';
import { assigneeToneOf } from '@/shared/lib/agent-identity.js';
import { assigneeLabelOf, processState } from '@/shared/lib/process-names.js';
import type { ServerFrame } from '@topos/core/protocol';
import { unknownAgentEvent } from '@topos/core/protocol';
import { WORK_DELTA_EVENT } from '@topos/plugin-work/wire';

afterEach(cleanup);

function workFrame(items: readonly Record<string, unknown>[]): ServerFrame {
  return {
    v: 2,
    runId: 'r1',
    seq: 1,
    ts: 1,
    kind: 'event',
    event: unknownAgentEvent(WORK_DELTA_EVENT, { type: WORK_DELTA_EVENT, added: items }),
  } as never;
}

function rowsOf(items: readonly Record<string, unknown>[]): readonly GuiRow[] {
  return applyFrame(emptyTranscript(), workFrame(items)).rows;
}

/**
 * **被叫停不是一次失败，也不是"还在跑"。**
 *
 * `cancelled` 是工作项真实的终态之一（`work/settle.ts` 的 `SettledWorkStatus`：
 * 被撤回 / 被级联收走的那些记 `cancelled` 而不是 `failed`）。少一条翻译不报错，
 * 屏幕上只是原样吐一个英文枚举——而那正好落在最需要说清楚的那一档上。
 */
describe('终态在清单上说得出人话', () => {
  it('被叫停的那一项不吐英文枚举，也不与失败同一个说法', () => {
    const rows = rowsOf([
      { id: 'w1', title: '撤回的那件事', status: 'cancelled', scope: 'session', assignee: 'self' },
      // 还有一项没干完，清单才是展开的（`TaskListCard` 的 `defaultOpen`）。
      { id: 'w2', title: '还在跑', status: 'in_progress', scope: 'session', assignee: 'self' },
    ]);
    const { container } = render(<TaskListCard rows={rows} />);
    const text = container.querySelector('[data-task="task-w1"]')?.textContent ?? '';

    expect(text.includes('cancelled')).toBe(false);
    expect(text.includes(processState('cancelled'))).toBe(true);
    expect(processState('cancelled')).not.toBe(processState('failed'));
  });
});

describe('工作项带着「谁在干」进投影', () => {
  it('执行者分类原样落进行里，不在投影这一步蒸发', () => {
    const rows = rowsOf([
      { id: 'w1', title: '跑构建', status: 'in_progress', scope: 'session', assignee: 'job' },
      { id: 'w2', title: '记一笔', status: 'in_progress', scope: 'session', assignee: 'self' },
    ]);

    expect(rows.map((row) => row.assignee)).toEqual(['job', 'self']);
  });

  it('父子关系与受阻原因一并带上——它们决定的是画在哪、画什么', () => {
    const rows = rowsOf([
      {
        id: 'w1',
        title: '等你点头',
        status: 'blocked',
        scope: 'session',
        assignee: 'self',
        parentId: 'root',
        blocked: { kind: 'awaiting-user', ref: 'req-9' },
      },
    ]);

    expect(rows[0]?.parentId).toBe('root');
    expect(rows[0]?.blockedKind).toBe('awaiting-user');
  });
});

/**
 * **这里用的是 `job` 与 `user`，不再是 `subagent`。**
 *
 * 派给子代理 / 团队成员的工作项在转录里**已经不建任务行**了：那一项由子代理卡 /
 * 成员卡承担，再建一条 `task-` 行就是同一件事两张卡、两个说法
 * （`test/transcript-work-one-card.test.ts`）。拿一个到不了这张卡的执行者当输入，
 * 断言只会退化成空转。`user`（正等着用户本人动手的那一档）与 `job` 同样是"该标"，
 * 且照旧走任务行——判别力一点没少。
 */
describe('后台跑着的东西在清单上看得出来', () => {
  it('后台作业与待处理各自留下标记，自己干的那条不留', () => {
    render(
      <TaskListCard
        rows={rowsOf([
          { id: 'w1', title: '跑构建', status: 'in_progress', scope: 'session', assignee: 'job' },
          {
            id: 'w2',
            title: '等你点头',
            status: 'in_progress',
            scope: 'session',
            assignee: 'user',
          },
          { id: 'w3', title: '记一笔', status: 'in_progress', scope: 'session', assignee: 'self' },
        ])}
      />,
    );

    const marked = [...document.querySelectorAll('[data-row="task"]')].map((node) =>
      node.getAttribute('data-assignee'),
    );
    // `self` 不标：那是缺省，处处标一遍等于处处没标。
    expect(marked).toEqual(['job', 'user', null]);
  });

  it('受阻在等人时说得出等的是什么', () => {
    render(
      <TaskListCard
        rows={rowsOf([
          {
            id: 'w1',
            title: '等你点头',
            status: 'blocked',
            scope: 'session',
            assignee: 'self',
            blocked: { kind: 'awaiting-user' },
          },
        ])}
      />,
    );

    expect(document.querySelector('[data-row="task"]')?.getAttribute('data-blocked')).toBe(
      'awaiting-user',
    );
  });
});

/**
 * **线上取值变了，界面必须跟上——而"跟上"不是加一个 fallback。**
 *
 * `topos-pluggable-core` D5 把 `subagent` / `member` 两支执行者改成了带命名空间的
 * 信封（实现搬去 `@topos/plugin-subagent` / `-team`，工作项那一块不再认识它们），
 * 而 `WorkItemView.assignee` 取的是**派发键**（`dispatchKeyOf`）。于是新写入的项
 * 报 `topos.subagent` / `topos.team.member`。
 *
 * 少了这一步的现象**不是崩**：标签退回一个英文枚举、色调掉回中性——那正是这个字段
 * 存在的理由（"有东西在背后跑着"）被悄悄抹掉的样子。
 *
 * 旧值同样要认：`<ws>/work/` 里改造之前落盘的项重放出来仍是裸的 `subagent` /
 * `member`。两套键都在同一张表里，因此这条用例把**四个取值**一起钉住。
 */
describe('执行者的线上取值换成了带命名空间的派发键', () => {
  it('新旧两套取值都认得出来：色调不掉回中性', () => {
    expect(assigneeToneOf('topos.subagent')).toBe(assigneeToneOf('subagent'));
    expect(assigneeToneOf('topos.team.member')).toBe(assigneeToneOf('member'));
    // 防空头支票：它们不是"都退回中性色"才相等的。
    expect(assigneeToneOf('topos.subagent')).not.toBe(assigneeToneOf(undefined));
    expect(assigneeToneOf('topos.team.member')).not.toBe(assigneeToneOf('topos.subagent'));
  });

  /**
   * **断言挪到了措辞表这一层，因为那张卡已经不是这两个键的落点了。**
   *
   * 这两支执行者的工作项在转录里不再建任务行（一项一张卡，由子代理卡 / 成员卡承担，
   * 见 `test/transcript-work-one-card.test.ts`），所以再拿 `TaskListCard` 去问
   * "标出来的是不是人话"，问的是一个渲染不出任何东西的输入——那是空转，不是绿灯。
   *
   * 但那条缺陷本身没消失：`assigneeLabelOf` 仍然是活跃条目浮坞显示这两档的唯一出口
   * （`ActiveDock.tsx`，那里的条目来自工作项树，两个派发键照样到得了）。判据因此落在
   * 这个函数上：**认不出的分类走"原样显示"兜底，于是屏幕上出现 `topos.subagent`
   * 这种东西**。断的是"给出来的那句话里没有那个键"，不是某句具体文案。
   */
  it('这两个键在措辞表上有人话，不会原样吐一个带点号的键', () => {
    const labels = ['topos.subagent', 'topos.team.member'].map((key) => assigneeLabelOf(key));

    expect(labels.every((label) => label !== undefined && !label.includes('topos.'))).toBe(true);
    // 与旧值同一句话：老项重放出来不该换个说法。
    expect(assigneeLabelOf('topos.subagent')).toBe(assigneeLabelOf('subagent'));
    expect(assigneeLabelOf('topos.team.member')).toBe(assigneeLabelOf('member'));
    // 防空头支票：两者不是"都退回同一句兜底"才相等的。
    expect(assigneeLabelOf('topos.subagent')).not.toBe(assigneeLabelOf('topos.team.member'));
  });
});
