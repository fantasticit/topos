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

import { assigneeToneOf } from '@/agent-identity.js';
import { processState } from '@/process-names.js';
import { TaskListCard } from '@/TaskListCard.js';
import { applyFrame, emptyTranscript, type GuiRow } from '@/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

function workFrame(items: readonly Record<string, unknown>[]): ServerFrame {
  return {
    v: 1,
    runId: 'r1',
    seq: 1,
    ts: 1,
    kind: 'event',
    event: { type: 'work.delta', added: items },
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

describe('后台跑着的东西在清单上看得出来', () => {
  it('后台作业与子代理各自留下标记，自己干的那条不留', () => {
    render(
      <TaskListCard
        rows={rowsOf([
          { id: 'w1', title: '跑构建', status: 'in_progress', scope: 'session', assignee: 'job' },
          {
            id: 'w2',
            title: '查端点',
            status: 'in_progress',
            scope: 'session',
            assignee: 'subagent',
          },
          { id: 'w3', title: '记一笔', status: 'in_progress', scope: 'session', assignee: 'self' },
        ])}
      />,
    );

    const marked = [...document.querySelectorAll('[data-row="task"]')].map((node) =>
      node.getAttribute('data-assignee'),
    );
    // `self` 不标：那是缺省，处处标一遍等于处处没标。
    expect(marked).toEqual(['job', 'subagent', null]);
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

  it('清单上标出来的仍是人话，不是一个带点号的键', () => {
    render(
      <TaskListCard
        rows={rowsOf([
          {
            id: 'w1',
            title: '查端点',
            status: 'in_progress',
            scope: 'session',
            assignee: 'topos.subagent',
          },
          {
            id: 'w2',
            title: '写第一稿',
            status: 'in_progress',
            scope: 'session',
            assignee: 'topos.team.member',
          },
        ])}
      />,
    );

    const nodes = [...document.querySelectorAll('[data-row="task"]')];
    // `data-assignee` 原样带派发键：界面据它分流，而不透明字符串本来就该原样落。
    expect(nodes.map((node) => node.getAttribute('data-assignee'))).toEqual([
      'topos.subagent',
      'topos.team.member',
    ]);
    /*
     * 判据是**它没有把键当标签吐出来**：认不出的分类会走"原样显示"那条兜底，
     * 于是屏幕上出现 `topos.subagent` 这种东西。断的是"正文里没有那个键"，
     * 而不是某句具体文案——文案随时会改，退化不会。
     */
    expect(nodes.some((node) => (node.textContent ?? '').includes('topos.'))).toBe(false);
  });
});
