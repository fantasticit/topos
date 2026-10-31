/**
 * 工作项展示描述符的生产侧（硬切 C4，design §23.9）：清单卡与活动行由 owner 交出数据。
 *
 * 这里接住了原先 App 转录里那几条工作项规则（`transcript-work.ts` / `TaskListCard.tsx` /
 * `active-dock.ts` 的工作项分支）——断言描述符结构，不断言 DOM：
 *
 *  - 一张卡装下这一轮建出来的项；基线不建卡、只对齐；上一轮的项在下一轮推进，更新落在
 *    上一轮那张卡上；
 *  - 派给能力块执行者的项开工即由执行者自己呈现，只在待办 / 受阻时留在卡上；
 *  - 焦点：只标一项，持有焦点的那张卡总是最后一个发（平台只认该插件最新一张卡上的焦点）；
 *  - 标签：执行者在前、受阻原因在后，等依赖时报那一项的标题；
 *  - 活动行：每一项一行（终态照发、供总进度计数），离开树的项同键发一张不带活动的。
 */
import { describe, expect, it } from 'vitest';

import type { AgentEvent } from '@topos/core/protocol';

import { workPresenterFor } from '@/presenter';
import { WORK_ACTIVITY_EVENT, WORK_CARD_EVENT } from '@/wire/events';
import type { WorkItemView } from '@/wire/view';

interface Display {
  readonly title: string;
  readonly icon?: string;
  readonly state?: string;
  readonly key?: string;
  readonly initiallyExpanded?: boolean;
  readonly placement?: string;
  readonly correlation?: { readonly key: string };
  readonly activity?: {
    readonly kindLabel: string;
    readonly status?: string;
    readonly statusLabel?: string;
    readonly detail?: string;
    readonly tags?: readonly { readonly label: string; readonly tone?: string }[];
  };
  readonly blocks?: readonly {
    readonly items: readonly {
      readonly label: string;
      readonly mark?: string;
      readonly state?: string;
      readonly tags?: readonly { readonly label: string; readonly tone?: string }[];
      readonly focused?: boolean;
      readonly key?: string;
    }[];
  }[];
}

function item(id: string, patch: Partial<WorkItemView> = {}): WorkItemView {
  return {
    id,
    title: `第 ${id} 项`,
    status: 'pending',
    scope: 'session',
    assignee: 'self',
    ...patch,
  };
}

function harness() {
  const frames: AgentEvent[] = [];
  const presenter = workPresenterFor({ workspace: {}, sessionId: 's1' }, (event) =>
    frames.push(event),
  );
  // 本会话有一次活着的运行（真实路径上 `prepare` 总在第一次写入之前起跑）。
  presenter.begin('r1');
  const of = (type: string): readonly Display[] =>
    frames.flatMap((event) =>
      event.type === '$unknown' && event.unknownType === type
        ? [(event.payload as { readonly display: Display }).display]
        : [],
    );
  return {
    presenter,
    frames,
    cards: () => of(WORK_CARD_EVENT),
    activities: () => of(WORK_ACTIVITY_EVENT),
    clear: () => frames.splice(0),
  };
}

const itemsOf = (card: Display | undefined) => card?.blocks?.[0]?.items ?? [];
const last = <T>(list: readonly T[]): T | undefined => list[list.length - 1];

describe('清单卡', () => {
  it('一张卡装下这一轮建出来的项：卡头「任务列表 n/m」，还有没干完的就展开、转圈', () => {
    const h = harness();
    h.presenter.publish(
      'r1',
      [item('a', { status: 'done' }), item('b', { status: 'in_progress' })],
      false,
    );

    const card = last(h.cards());
    expect(card).toMatchObject({
      title: '任务列表',
      icon: 'circle-notch',
      state: '1/2',
      initiallyExpanded: true,
      key: 'run:r1',
    });
    expect(itemsOf(card).map((one) => [one.label, one.mark, one.state, one.key])).toEqual([
      ['第 a 项', 'done', '已完成', 'item:a'],
      ['第 b 项', 'running', '运行中', 'item:b'],
    ]);
  });

  it('都收场了卡头换成对勾、不再展开；取消落「已停止」那一档', () => {
    const h = harness();
    h.presenter.publish(
      'r1',
      [
        item('a', { status: 'done' }),
        item('b', { status: 'failed' }),
        item('c', { status: 'cancelled' }),
      ],
      false,
    );

    const card = last(h.cards());
    expect([card?.icon, card?.state, card?.initiallyExpanded]).toEqual(['check', '3/3', false]);
    expect(itemsOf(card).map((one) => one.mark)).toEqual(['done', 'failed', 'stopped']);
  });

  it('基线不建卡；基线里消失的项从卡上撤掉', () => {
    const h = harness();
    h.presenter.publish('r1', [item('old')], true);
    expect(h.cards()).toEqual([]);

    h.presenter.publish('r1', [item('old'), item('new')], false);
    expect(itemsOf(last(h.cards())).map((one) => one.key)).toEqual(['item:new']);

    h.presenter.publish('r2', [item('old')], true);
    // 卡上不剩一项：同键改发一张只喂活动面板的空描述符，平台据此把卡从转录撤下。
    expect(last(h.cards())).toEqual({ title: '任务列表', key: 'run:r1', placement: 'activity' });
  });

  it('上一轮建的项在下一轮推进，更新落在上一轮那张卡上', () => {
    const h = harness();
    h.presenter.publish('r1', [item('a')], false);
    h.clear();

    h.presenter.publish('r2', [item('a', { status: 'in_progress' })], false);

    expect(h.cards().map((card) => card.key)).toEqual(['run:r1']);
    expect(itemsOf(last(h.cards())).map((one) => one.mark)).toEqual(['running']);
  });

  it('派给能力块执行者的项只在待办 / 受阻时留在卡上，开工即交给执行者自己的卡', () => {
    const h = harness();
    const dispatched = (status: WorkItemView['status']) =>
      item('s', { assignee: 'topos.subagent', status });
    h.presenter.publish('r1', [item('a'), dispatched('pending')], false);
    expect(itemsOf(last(h.cards())).map((one) => one.key)).toEqual(['item:a', 'item:s']);

    h.presenter.publish('r1', [item('a'), dispatched('in_progress')], false);
    expect(itemsOf(last(h.cards())).map((one) => one.key)).toEqual(['item:a']);

    // 卡上只剩那一项、它又开工了：整张卡从转录撤下，执行者自己的卡接手。
    const solo = harness();
    solo.presenter.publish('r1', [dispatched('pending')], false);
    solo.presenter.publish('r1', [dispatched('in_progress')], false);
    expect(last(solo.cards())?.placement).toBe('activity');
  });

  it('标签：执行者在前、受阻原因在后；等依赖时报那一项的标题，引用文法转成纯文本', () => {
    const h = harness();
    h.presenter.publish(
      'r1',
      [
        item('dep', { title: '核对 @file{a.md|发布说明} 的版本号' }),
        item('x', {
          assignee: 'job',
          status: 'blocked',
          dependsOn: ['dep'],
          blocked: { kind: 'awaiting-dependency', ref: 'dep' },
        }),
        item('y', { status: 'blocked', blocked: { kind: 'awaiting-approval', ref: 'ap-1' } }),
      ],
      false,
    );

    const [, x, y] = itemsOf(last(h.cards()));
    expect(x?.tags).toEqual([
      { label: '后台作业', tone: 'teal' },
      { label: '等待「核对 @发布说明 的版本号」', tone: 'amber' },
    ]);
    expect(y?.tags).toEqual([{ label: '等待审批', tone: 'amber' }]);
  });

  it('焦点只标一项，持有焦点的那张卡总是最后一个发', () => {
    const h = harness();
    h.presenter.publish('r1', [item('a')], false);
    h.presenter.publish('r2', [item('a'), item('b')], false);
    h.presenter.focus('a');
    h.clear();

    h.presenter.publish('r2', [item('a'), item('b', { status: 'in_progress' })], false);

    expect(h.cards().map((card) => card.key)).toEqual(['run:r2', 'run:r1']);
    expect(itemsOf(last(h.cards())).map((one) => one.focused === true)).toEqual([true]);
  });
});

describe('活动行', () => {
  it('每一项一行：类别词、闭集状态、状态词、关联键；只喂活动面板', () => {
    const h = harness();
    h.presenter.publish('r1', [item('a', { status: 'in_progress' })], false);

    expect(h.activities()).toEqual([
      {
        title: '第 a 项',
        icon: 'list-checks',
        tone: 'green',
        key: 'item:a',
        placement: 'activity',
        correlation: { key: 'a' },
        activity: { kindLabel: '工作项', status: 'running', statusLabel: '运行中' },
      },
    ]);
  });

  it('依赖那一行：单前置报标题，多前置报还欠几项与当前在等谁；前置满足即不说', () => {
    const h = harness();
    const tree = (depStatus: WorkItemView['status']) => [
      item('p1', { title: '安全审计', status: depStatus }),
      item('p2', { title: '性能评估' }),
      item('one', {
        dependsOn: ['p1'],
        status: 'blocked',
        blocked: { kind: 'awaiting-dependency', ref: 'p1' },
      }),
      item('two', { dependsOn: ['p1', 'p2'] }),
    ];
    h.presenter.publish('r1', tree('pending'), false);
    const detailOf = (key: string) =>
      [...h.activities()].reverse().find((one) => one.key === key)?.activity?.detail;

    expect(detailOf('item:one')).toBe('需先完成「安全审计」');
    expect(detailOf('item:two')).toBe('需先完成 2 项前置工作项，当前等待「安全审计」');

    h.presenter.publish(
      'r1',
      tree('done').map((one) => (one.id === 'one' ? item('one', { dependsOn: ['p1'] }) : one)),
      false,
    );
    expect(detailOf('item:one')).toBeUndefined();
  });

  it('离开树的项同键发一张不带活动的；外部 Agent 的会话容器项不进面板', () => {
    const h = harness();
    h.presenter.publish('r1', [item('a'), item('external-agents-s1', { assignee: 'self' })], false);
    expect(h.activities().map((one) => one.key)).toEqual(['item:a']);

    h.presenter.publish('r1', [], false);
    expect(last(h.activities())).toEqual({
      title: '第 a 项',
      key: 'item:a',
      placement: 'activity',
    });
  });

  it('派给非自己的执行者时带一枚执行者徽章（与清单卡标签同一份措辞与色调）', () => {
    const h = harness();
    h.presenter.publish('r1', [item('a', { assignee: 'job' }), item('b')], false);

    expect(h.activities().map((one) => [one.key, one.activity?.tags])).toEqual([
      ['item:a', [{ label: '后台作业', tone: 'teal' }]],
      ['item:b', undefined],
    ]);
  });

  it('没变就不重发', () => {
    const h = harness();
    h.presenter.publish('r1', [item('a')], false);
    h.clear();

    h.presenter.publish('r1', [item('a')], false);

    expect(h.frames).toEqual([]);
  });
});
