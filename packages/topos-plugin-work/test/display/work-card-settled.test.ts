/**
 * 清单卡卡头「只有真在做才转」（`topos-work-card-settled-state`，用户 2026-10-30 裁决）。
 *
 *  - 待办、受阻不算在跑；
 *  - 进行中的本会话项要本会话有活着的运行才算在跑：运行收场时插件重发卡，卡头与那一项都停转，
 *    那一项降成静态待办图形、状态字「已中断」，**工作项数据不改**；
 *  - **只有本会话项**看本会话运行；后台作业、扩展执行者（成员、子代理、外部 Agent）与用户的项按自己的状态显示；
 *  - 本会话活着与否只由运行起跑（`begin`）与收场（`settle`）成对决定，写入与换焦点不顺带记活（第三棒）。
 *
 * 断言描述符结构（闭集图标 / 标记），不断言 DOM。
 */
import { describe, expect, it } from 'vitest';

import type { AgentEvent } from '@topos/core/protocol';

import { SESSION_STATE_LIMIT, workPresenterFor } from '@/presenter';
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

/** 缺省先让 `r1` 起跑：本会话有一次活着的运行（真实路径上 `prepare` 总在第一次写入之前）。 */
function harness(options: { readonly begun?: boolean } = {}) {
  const frames: AgentEvent[] = [];
  const presenter = workPresenterFor({ workspace: {}, sessionId: 's1' }, (event) =>
    frames.push(event),
  );
  if (options.begun !== false) {
    presenter.begin('r1');
  }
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

  it('没有起跑的运行写入与换焦点不记活：进行中的本会话项不转', () => {
    const h = harness({ begun: false });
    h.presenter.publish('r1', [item('b', { status: 'in_progress' })], false);
    h.presenter.focus('b');

    expect(h.last()?.icon).toBe('list-checks');
    expect(marksOf(h.last())).toEqual([['pending', '已中断']]);
  });
});

/**
 * 运行收场之后四类执行者各自的卡头与活动行（用户 2026-10-30 重申：只有本会话项看本会话运行）。
 * 扩展执行者的项开工即离开清单卡，只看活动行。
 */
describe('只有本会话项看本会话运行', () => {
  const settledAfter = (assignee: string) => {
    const h = harness();
    h.presenter.publish(
      'r1',
      [item('a', { status: 'done' }), item('x', { status: 'in_progress', assignee })],
      false,
    );
    h.presenter.settle('r1');
    return h;
  };

  it('本会话项：卡头静态，条目与活动行「已中断」', () => {
    const h = settledAfter('self');
    expect(h.last()?.icon).toBe('list-checks');
    expect(marksOf(h.last())[1]).toEqual(['pending', '已中断']);
    expect(rowOf(h.activity('x'))).toEqual(['pending', '已中断']);
  });

  it('后台作业项：卡头照转，条目与活动行运行中', () => {
    const h = settledAfter('job');
    expect(h.last()?.icon).toBe('circle-notch');
    expect(marksOf(h.last())[1]).toEqual(['running', '运行中']);
    expect(rowOf(h.activity('x'))).toEqual(['running', '运行中']);
  });

  it('扩展执行者（团队成员 / 子代理 / 外部 Agent）的项：活动行照旧运行中', () => {
    for (const assignee of ['topos.team.member', 'topos.subagent', 'topos.external-agent']) {
      const h = settledAfter(assignee);
      expect([assignee, ...rowOf(h.activity('x'))]).toEqual([assignee, 'running', '运行中']);
    }
  });

  it('用户项：照原样运行中，不出现「待处理」标签配「已中断」', () => {
    const h = settledAfter('user');
    expect(h.last()?.icon).toBe('circle-notch');
    expect(marksOf(h.last())[1]).toEqual(['running', '运行中']);
    expect(rowOf(h.activity('x'))).toEqual(['running', '运行中']);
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
    first.begin('r1');
    first.publish('r1', [item('b', { status: 'in_progress' })], false);
    first.settle('r1');

    workPresenterFor({ workspace, sessionId: 's1' }, (event) => frames.push(event)).begin('r2');

    expect(icons()).toEqual(['circle-notch', 'list-checks', 'circle-notch']);
  });

  it('另一条会话不受影响', () => {
    const frames: AgentEvent[] = [];
    const workspace = {};
    const first = workPresenterFor({ workspace, sessionId: 's1' }, () => undefined);
    first.begin('r1');
    first.publish('r1', [item('b', { status: 'in_progress' })], false);
    first.settle('r1');

    workPresenterFor({ workspace, sessionId: 's2' }, (event) => frames.push(event)).begin('r2');

    expect(frames).toEqual([]);
  });
});

/**
 * 会话状态的释放（第三棒）：插件公共 API 没有会话关闭 / 删除的钩子，每个工作区下的会话状态是一张有界的最近使用表。
 * 判据：被释放的会话再起跑时不再重发任何卡（它的归属表已不在）；仍有活着的运行的会话不被释放。
 */
describe('会话状态有界', () => {
  const seeded = (workspace: object, sessionId: string, settle: boolean) => {
    const presenter = workPresenterFor({ workspace, sessionId }, () => undefined);
    presenter.begin(`${sessionId}-r1`);
    presenter.publish(`${sessionId}-r1`, [item('b', { status: 'in_progress' })], false);
    if (settle) {
      presenter.settle(`${sessionId}-r1`);
    }
  };
  const framesOnBegin = (workspace: object, sessionId: string): readonly AgentEvent[] => {
    const frames: AgentEvent[] = [];
    const presenter = workPresenterFor({ workspace, sessionId }, (event) => frames.push(event));
    presenter.begin(`${sessionId}-again`);
    return frames;
  };

  it('超过上限：最久未用、且没有活着的运行的会话被释放', () => {
    const workspace = {};
    for (let index = 0; index <= SESSION_STATE_LIMIT; index += 1) {
      seeded(workspace, `s${String(index)}`, true);
    }

    expect(framesOnBegin(workspace, 's0')).toEqual([]);
    expect(framesOnBegin(workspace, `s${String(SESSION_STATE_LIMIT)}`)).not.toEqual([]);
  });

  it('淘汰按最近使用：刚用过的旧会话留下，淘汰的是下一条最久未用的', () => {
    const workspace = {};
    for (let index = 0; index < SESSION_STATE_LIMIT; index += 1) {
      seeded(workspace, `s${String(index)}`, true);
    }
    workPresenterFor({ workspace, sessionId: 's0' }, () => undefined);
    seeded(workspace, 'newcomer', true);

    expect(framesOnBegin(workspace, 's1')).toEqual([]);
    expect(framesOnBegin(workspace, 's0')).not.toEqual([]);
  });

  it('仍有活着的运行的会话不被释放', () => {
    const workspace = {};
    seeded(workspace, 's0', false);
    for (let index = 1; index <= SESSION_STATE_LIMIT; index += 1) {
      seeded(workspace, `s${String(index)}`, true);
    }
    const frames: AgentEvent[] = [];
    workPresenterFor({ workspace, sessionId: 's0' }, (event) => frames.push(event)).settle('s0-r1');

    expect(frames).not.toEqual([]);
  });
});
