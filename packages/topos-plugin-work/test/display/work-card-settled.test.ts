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
import { WORK_CARD_EVENT } from '@/wire/events';
import type { WorkItemView } from '@/wire/view';

interface CardDisplay {
  readonly icon?: string;
  readonly state?: string;
  readonly blocks?: readonly {
    readonly items: readonly { readonly mark?: string; readonly state?: string }[];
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
  const presenter = workPresenterFor({}, (event) => frames.push(event));
  const cards = (): readonly CardDisplay[] =>
    frames.flatMap((event) =>
      event.type === '$unknown' && event.unknownType === WORK_CARD_EVENT
        ? [(event.payload as { readonly display: CardDisplay }).display]
        : [],
    );
  return { presenter, cards, last: () => cards().at(-1) };
}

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
