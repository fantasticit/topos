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

import { processState } from '@/ui/view-helpers';
import { TaskListCard } from '@/ui/TaskListCard';
import { rowsOf } from '@/../test/ui/fixtures/projected-tasks';

afterEach(cleanup);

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
    const text =
      container.querySelector('[data-task="@topos/plugin-work:task:w1"]')?.textContent ?? '';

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
