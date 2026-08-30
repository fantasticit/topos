/**
 * **同一个工作项在面板上只出一条，哪怕转录里给了它两行。**
 *
 * ## 这条是被一次真实缺陷逼出来的
 *
 * 转录此前会为一条派给成员的工作项建**两行**：`@topos/plugin-work:task:<workId>`（状态来自工作项树）与
 * `member::<成员>::<workId>`（状态来自成员报告）。两者更新时机不同，屏幕上于是一张卡
 * 说「进行中」、另一张说「已完成」——用户报的正是这一幕。
 *
 * 那个缺陷已经从源头修掉了（`transcript-work.ts`：成员 / 子代理的项不再另建任务行）。
 * **但面板这一侧当时也会跟着出两条**，而它自己拦不住：`activeDockViewOf` 的 `covered`
 * 只挡「树那一轮」，转录那一轮是照单全收的。也就是说面板不重复**是因为上游不再犯错**，
 * 不是因为它自己成立。
 *
 * 这条用例把判据钉在面板自己身上：**喂两行指向同一工作项的转录行，面板只出一条。**
 * 上游哪天换个入口再产生重复（重放、续传、别的插件也建一行），这里当场红。
 *
 * ## 为什么不能按行标识去重
 *
 * 两行的**行标识本来就不同**（一个 `@topos/plugin-work:task:w1`、一个 `member::阿岚::w1`）——按它去重等于
 * 没去重。判据必须是它们指向的**工作项标识**。
 *
 * ## `workflow` 是刻意的例外
 *
 * 流程行不是工作项，`workIdOfRow` 对它回 `undefined`。拿 `undefined` 当键去重会把一屏
 * 流程合并成一条——那是比重复更糟的丢失。所以去重只对**认得出工作项标识**的行生效。
 */
import { describe, expect, it } from 'vitest';

import { activeDockViewOf } from '@/../test/ui/fixtures/dock.js';
import type { GuiRow } from '@/../test/ui/fixtures/dock.js';

function taskRow(workId: string, status: string): GuiRow {
  return {
    id: `@topos/plugin-work:task:${workId}`,
    kind: 'task',
    seq: 1,
    frozen: false,
    preview: '核对财报口径',
    status,
  } as GuiRow;
}

function memberRow(member: string, workId: string, status: string): GuiRow {
  return {
    id: `member::${member}::${workId}`,
    kind: 'member',
    seq: 2,
    frozen: false,
    name: member,
    expert: 'researcher',
    preview: '核对财报口径',
    status,
  } as GuiRow;
}

function workflowRow(id: string): GuiRow {
  return {
    id,
    kind: 'workflow',
    seq: 3,
    frozen: false,
    preview: '发布流程',
    status: 'running',
  } as GuiRow;
}

describe('面板对同一个工作项只出一条', () => {
  it('转录给了两行指向同一项时，面板合成一条', () => {
    const view = activeDockViewOf(
      [taskRow('w1', 'in_progress'), memberRow('阿岚', 'w1', 'running')],
      [],
    );

    expect(view.items).toHaveLength(1);
  });

  /**
   * **留下的那一条要是带身份的那个。** 成员行手里有成员名与专家（面板据此算图标与色调，
   * 与转录卡同源）；任务行没有。留错了那一条，面板上那位成员会退化成一个无名工作项。
   */
  it('留下的是带身份的那一行', () => {
    const view = activeDockViewOf(
      [taskRow('w1', 'in_progress'), memberRow('阿岚', 'w1', 'running')],
      [],
    );

    expect(view.items[0]?.kind).toBe('member');
  });

  it('先来的是成员行时同样只出一条，且仍是它', () => {
    const view = activeDockViewOf(
      [memberRow('阿岚', 'w1', 'running'), taskRow('w1', 'in_progress')],
      [],
    );

    expect([view.items.length, view.items[0]?.kind]).toEqual([1, 'member']);
  });

  it('指向不同工作项的两行各自出一条', () => {
    const view = activeDockViewOf([taskRow('w1', 'in_progress'), taskRow('w2', 'in_progress')], []);

    expect(view.items).toHaveLength(2);
  });

  /**
   * **流程行不是工作项，不参与去重。** 拿 `undefined` 当键会把它们合并成一条。
   */
  it('多条流程行照旧各出一条', () => {
    const view = activeDockViewOf([workflowRow('wf-1'), workflowRow('wf-2')], []);

    expect(view.items).toHaveLength(2);
  });
});
