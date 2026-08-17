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
