/**
 * 清单卡卡头「只有真在做才转」（`topos-work-card-settled-state`，用户 2026-10-30 裁决）。
 *
 *  - 待办、受阻不算在跑；
 *  - 进行中的本会话项要本会话有活着的运行才算在跑：运行收场时插件重发卡，卡头与那一项都停转，
 *    那一项降成静态待办图形、状态字「已中断」，**工作项数据不改**；
 *  - 后台作业项的执行者不随运行结束，收场后照转。
 *
 * 断言描述符结构（闭集图标 / 标记），不断言 DOM。
 */
import { describe, expect, it } from 'vitest';

import type { AgentEvent } from '@topos/core/protocol';

import { workPresenterFor } from '@/presenter';
import { WORK_ACTIVITY_EVENT, WORK_CARD_EVENT } from '@/wire/events';
import type { WorkItemView } from '@/wire/view';

interface CardDisplay {
  readonly icon?: string;
  readonly state?: string;
  readonly blocks?: readonly {
    readonly items: readonly { readonly mark?: string; readonly state?: string }[];
  }[];
}

interface ActivityDisplay {
  readonly key?: string;
  readonly activity?: { readonly status?: string; readonly statusLabel?: string };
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
  const cards = (): readonly CardDisplay[] =>
    frames.flatMap((event) =>
      event.type === '$unknown' && event.unknownType === WORK_CARD_EVENT
        ? [(event.payload as { readonly display: CardDisplay }).display]
        : [],
    );
  const activity = (id: string): ActivityDisplay | undefined =>
    frames
      .flatMap((event) =>
        event.type === '$unknown' && event.unknownType === WORK_ACTIVITY_EVENT
          ? [(event.payload as { readonly display: ActivityDisplay }).display]
          : [],
      )
      .filter((display) => display.key === `item:${id}`)
      .at(-1);
  return { presenter, cards, activity, last: () => cards().at(-1) };
}

/** 活动行的 [图形, 状态字]，与 `marksOf` 同形，便于直接比对。 */
const rowOf = (display: ActivityDisplay | undefined) => [
  display?.activity?.status,
  display?.activity?.statusLabel,
];

const marksOf = (card: CardDisplay | undefined) =>
  (card?.blocks?.[0]?.items ?? []).map((one) => [one.mark, one.state]);

describe('卡头只在有执行者在做时转', () => {
  it('一项完成、一项待办：卡头不转，用静态清单图标，进度照写', () => {
    const h = harness();
    h.presenter.publish('r1', [item('a', { status: 'done' }), item('b')], false);

    expect([h.last()?.icon, h.last()?.state]).toEqual(['list-checks', '1/2']);
  });

  it('运行收场后重发：进行中的本会话项停转，降成静态待办图形并标「已中断」', () => {
    const h = harness();
    h.presenter.publish(
      'r1',
      [item('a', { status: 'done' }), item('b', { status: 'in_progress' })],
      false,
    );
    expect(h.last()?.icon).toBe('circle-notch');

    h.presenter.settle('r1');

    expect(h.last()?.icon).toBe('list-checks');
    expect(marksOf(h.last())).toEqual([
      ['done', '已完成'],
      ['pending', '已中断'],
    ]);
  });

  it('后台作业项在运行收场后照转', () => {
    const h = harness();
    h.presenter.publish('r1', [item('j', { status: 'in_progress', assignee: 'job' })], false);
    h.presenter.settle('r1');

    expect(h.last()?.icon).toBe('circle-notch');
    expect(marksOf(h.last())).toEqual([['running', '运行中']]);
  });

  it('收场之后同一次运行的迟到写入不把本会话项复活', () => {
    const h = harness();
    h.presenter.publish('r1', [item('b', { status: 'in_progress' })], false);
    h.presenter.settle('r1');
    h.presenter.publish('r1', [item('b', { status: 'in_progress' }), item('c')], false);

    expect(h.last()?.icon).toBe('list-checks');
  });

  it('新一轮运行动了工作项：本会话重新有活着的运行，停在进行中的项又算在跑', () => {
    const h = harness();
    h.presenter.publish('r1', [item('b', { status: 'in_progress' })], false);
    h.presenter.settle('r1');
    h.presenter.focus('r2', 'b');

    expect(h.last()?.icon).toBe('circle-notch');
  });
});

describe('活动面板与清单卡同一判据（用户 2026-10-30 裁决 5）', () => {
  it('运行收场后停在进行中的本会话项：活动行与卡上条目同为静态待办图形、「已中断」', () => {
    const h = harness();
    h.presenter.publish('r1', [item('b', { status: 'in_progress' })], false);
    expect(rowOf(h.activity('b'))).toEqual(['running', '运行中']);

    h.presenter.settle('r1');

    expect(rowOf(h.activity('b'))).toEqual(marksOf(h.last())[0]);
    expect(rowOf(h.activity('b'))).toEqual(['pending', '已中断']);
  });

  it('后台作业项收场后活动行照旧运行中，与卡上条目一致', () => {
    const h = harness();
    h.presenter.publish('r1', [item('j', { status: 'in_progress', assignee: 'job' })], false);
    h.presenter.settle('r1');

    expect(rowOf(h.activity('j'))).toEqual(marksOf(h.last())[0]);
    expect(rowOf(h.activity('j'))).toEqual(['running', '运行中']);
  });
});

describe('新一轮起跑即重算（用户 2026-10-30 裁决 6）', () => {
  it('收场后新运行起跑、尚未动工作项：卡头、条目与活动行立即重新转', () => {
    const h = harness();
    h.presenter.publish('r1', [item('b', { status: 'in_progress' })], false);
    h.presenter.settle('r1');
    expect(h.last()?.icon).toBe('list-checks');

    h.presenter.begin('r2');

    expect(h.last()?.icon).toBe('circle-notch');
    expect(marksOf(h.last())).toEqual([['running', '运行中']]);
    expect(rowOf(h.activity('b'))).toEqual(['running', '运行中']);
  });

  it('已收场的运行再报起跑不复活', () => {
    const h = harness();
    h.presenter.publish('r1', [item('b', { status: 'in_progress' })], false);
    h.presenter.settle('r1');
    h.presenter.begin('r1');

    expect(h.last()?.icon).toBe('list-checks');
  });
});

describe('会话状态跨轮次接续', () => {
  it('宿主每一轮新开一个会话上下文：同一工作区、同一会话标识仍是同一份状态', () => {
    const frames: AgentEvent[] = [];
    const workspace = {};
    const icons = () =>
      frames.flatMap((event) =>
        event.type === '$unknown' && event.unknownType === WORK_CARD_EVENT
          ? [(event.payload as { readonly display: CardDisplay }).display.icon]
          : [],
      );
    const first = workPresenterFor({ workspace, sessionId: 's1' }, (event) => frames.push(event));
    first.publish('r1', [item('b', { status: 'in_progress' })], false);
    first.settle('r1');

    workPresenterFor({ workspace, sessionId: 's1' }, (event) => frames.push(event)).begin('r2');

    expect(icons()).toEqual(['circle-notch', 'list-checks', 'circle-notch']);
  });

  it('另一条会话不受影响', () => {
    const frames: AgentEvent[] = [];
    const workspace = {};
    const first = workPresenterFor({ workspace, sessionId: 's1' }, () => undefined);
    first.publish('r1', [item('b', { status: 'in_progress' })], false);
    first.settle('r1');

    workPresenterFor({ workspace, sessionId: 's2' }, (event) => frames.push(event)).begin('r2');

    expect(frames).toEqual([]);
  });
});
