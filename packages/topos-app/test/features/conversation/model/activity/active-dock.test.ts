/**
 * 活动面板的**通用投影**契约（U7，design §23.9 S-APP-08）：平台只认「带 `activity` 的最新
 * 键控描述符」，不认识任何插件。夹具是两个中性的合成 owner，帧按逃生舱形态构造。
 *
 * 钉住的几条：排序按首帧、原位替换；同 `correlation.key` 只留依赖方（互不依赖两行都留）；
 * 终态离开面板但计入总进度；停用插件的行移除且不计进度；每插件 12 行上限与超出数；
 * 过渡期的子代理 / 成员行与通用行同键时留过渡期那一行。
 */
import { unknownAgentEvent, type ServerFrame } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';
import { describe, expect, it } from 'vitest';

import {
  activeDockViewOf,
  DOCK_PER_OWNER_LIMIT,
  type DockPlugins,
} from '@/features/conversation/model/activity/active-dock.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import type {
  GuiRow,
  TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { activityAnchorOf } from '@/features/conversation/ui/transcript/plugin-card-context.js';

const ALPHA = '@fixture/alpha';
const BETA = '@fixture/beta';

interface Activity {
  readonly owner: string;
  readonly key: string;
  readonly title?: string;
  readonly status?: string;
  readonly correlation?: string;
  readonly progress?: unknown;
  /** 不带 `activity` 的描述符：这一行离开面板。 */
  readonly bare?: boolean;
}

function displayOf(one: Activity) {
  return {
    title: one.title ?? `条目 ${one.key}`,
    key: one.key,
    placement: 'activity',
    ...(one.correlation === undefined ? {} : { correlation: { key: one.correlation } }),
    ...(one.bare === true
      ? {}
      : {
          activity: {
            kindLabel: '合成条目',
            ...(one.status === undefined ? {} : { status: one.status }),
            ...(one.progress === undefined ? {} : { progress: one.progress }),
          },
        }),
  };
}

function frameOf(seq: number, one: Activity): ServerFrame {
  const type = pluginEventType(one.owner, 'activity');
  return {
    v: 2,
    runId: 'r1',
    seq,
    ts: seq,
    kind: 'event',
    event: unknownAgentEvent(type, { type, display: displayOf(one) }),
  } as unknown as ServerFrame;
}

function rowsOf(activities: readonly Activity[], before: readonly GuiRow[] = []) {
  const initial: TranscriptState = { ...emptyTranscript(), rows: [...before] };
  return activities.reduce<TranscriptState>(
    (state, one, index) => applyFrame(state, frameOf(index + 1, one)),
    initial,
  ).rows;
}

function anchorsOf(rows: readonly GuiRow[], plugins?: DockPlugins): readonly string[] {
  return activeDockViewOf(rows, [], plugins).items.map((item) => item.rowId);
}

const anchor = activityAnchorOf;

describe('活动面板：排序与原位替换', () => {
  it('跨插件交错按首帧先后排；同 (owner, key) 后到的帧原位替换，不挪位置', () => {
    const rows = rowsOf([
      { owner: ALPHA, key: 'a', status: 'running' },
      { owner: BETA, key: 'b', status: 'pending' },
      { owner: ALPHA, key: 'a', status: 'blocked', title: '换过的标题' },
    ]);
    const items = activeDockViewOf(rows, []).items;

    expect(items.map((item) => item.rowId)).toEqual([anchor(ALPHA, 'a'), anchor(BETA, 'b')]);
    expect([items[0]?.title, items[0]?.status]).toEqual(['换过的标题', 'blocked']);
  });

  it('最新描述符不再带 activity 时那一行离开面板，且不再计数', () => {
    const rows = rowsOf([
      { owner: ALPHA, key: 'a', status: 'running' },
      { owner: ALPHA, key: 'a', bare: true },
    ]);
    expect(activeDockViewOf(rows, [])).toMatchObject({
      items: [],
      progress: { done: 0, total: 0 },
    });
  });

  it('非法进度整格不出，行本身照常在', () => {
    const rows = rowsOf([
      { owner: ALPHA, key: 'a', status: 'running', progress: { done: 5, total: 3 } },
    ]);
    const items = activeDockViewOf(rows, []).items;
    expect(items.map((item) => item.rowId)).toEqual([anchor(ALPHA, 'a')]);
    expect(items[0]?.kind === 'activity' ? items[0].progress : 'legacy').toBeUndefined();
  });
});

describe('活动面板：同一关联键的跨插件去重', () => {
  const shared: readonly Activity[] = [
    { owner: ALPHA, key: 'a', status: 'running', correlation: 'w-1' },
    { owner: BETA, key: 'b', status: 'running', correlation: 'w-1' },
  ];

  it('依赖图有向可达时只留依赖方，位置取被合并各行中最早的首帧', () => {
    const betaDependsOnAlpha: DockPlugins = {
      dependsOn: (dependent, dependency) => dependent === BETA && dependency === ALPHA,
      disabled: () => false,
    };
    const rows = rowsOf([...shared, { owner: ALPHA, key: 'c', status: 'running' }]);

    expect(anchorsOf(rows, betaDependsOnAlpha)).toEqual([anchor(BETA, 'b'), anchor(ALPHA, 'c')]);
    expect(activeDockViewOf(rows, [], betaDependsOnAlpha).progress.total).toBe(2);
  });

  it('方向反过来时留的是另一方', () => {
    const alphaDependsOnBeta: DockPlugins = {
      dependsOn: (dependent, dependency) => dependent === ALPHA && dependency === BETA,
      disabled: () => false,
    };
    expect(anchorsOf(rowsOf(shared), alphaDependsOnBeta)).toEqual([anchor(ALPHA, 'a')]);
  });

  it('两插件互不依赖时两行都保留——撞键不能藏掉别人的行', () => {
    const rows = rowsOf(shared);
    expect(anchorsOf(rows)).toEqual([anchor(ALPHA, 'a'), anchor(BETA, 'b')]);
    expect(activeDockViewOf(rows, []).progress.total).toBe(2);
  });
});

describe('活动面板：终态与停用', () => {
  it.each(['done', 'failed', 'stopped'])('%s 离开面板但计入总进度', (status) => {
    const rows = rowsOf([
      { owner: ALPHA, key: 'a', status },
      { owner: ALPHA, key: 'b', status: 'running' },
    ]);
    const view = activeDockViewOf(rows, []);

    expect(view.items.map((item) => item.rowId)).toEqual([anchor(ALPHA, 'b')]);
    expect(view.progress).toEqual({ done: status === 'done' ? 1 : 0, total: 2 });
  });

  it('没有状态的行照样进面板，但不计进总进度', () => {
    const view = activeDockViewOf(rowsOf([{ owner: ALPHA, key: 'a' }]), []);
    expect([view.items.length, view.progress.total]).toEqual([1, 0]);
  });

  it('停用插件的行移除，且不计进总进度', () => {
    const rows = rowsOf([
      { owner: ALPHA, key: 'a', status: 'running' },
      { owner: BETA, key: 'b', status: 'done' },
      { owner: BETA, key: 'c', status: 'running' },
    ]);
    const betaDisabled: DockPlugins = {
      dependsOn: () => false,
      disabled: (owner) => owner === BETA,
    };
    const view = activeDockViewOf(rows, [], betaDisabled);

    expect(view.items.map((item) => item.rowId)).toEqual([anchor(ALPHA, 'a')]);
    expect(view.progress).toEqual({ done: 0, total: 1 });
  });
});

describe('活动面板：每插件上限', () => {
  it('单个插件超出上限的不画、只报数；别的插件不受它挤占', () => {
    const many = Array.from({ length: DOCK_PER_OWNER_LIMIT + 2 }, (_, index) => ({
      owner: ALPHA,
      key: `a${String(index)}`,
      status: 'running',
    }));
    const rows = rowsOf([...many, { owner: BETA, key: 'b', status: 'running' }]);
    const view = activeDockViewOf(rows, []);
    const alphaShown = view.items.filter(
      (item) => item.kind === 'activity' && item.owner === ALPHA,
    );

    expect(alphaShown.map((item) => item.rowId)).toEqual(
      many.slice(0, DOCK_PER_OWNER_LIMIT).map((one) => anchor(ALPHA, one.key)),
    );
    expect(view.items.at(-1)?.rowId).toBe(anchor(BETA, 'b'));
    expect(view.overflow).toEqual([{ owner: ALPHA, count: 2 }]);
    // 没画出来的照样计进总进度。
    expect(view.progress.total).toBe(DOCK_PER_OWNER_LIMIT + 3);
  });
});

describe('活动面板：过渡期的子代理 / 成员行', () => {
  const memberRow: GuiRow = {
    id: 'member::侦查手::w-1',
    kind: 'member',
    seq: 0,
    frozen: false,
    name: '侦查手',
    status: 'running',
  };

  it('与通用行同关联键时留过渡期那一行，并替那一项计进总进度', () => {
    const rows = rowsOf(
      [{ owner: ALPHA, key: 'a', status: 'running', correlation: 'w-1' }],
      [memberRow],
    );
    const view = activeDockViewOf(rows, []);

    expect(view.items.map((item) => [item.kind, item.rowId])).toEqual([
      ['member', 'member::侦查手::w-1'],
    ]);
    expect(view.progress.total).toBe(1);
  });

  it('没有替下任何通用行的过渡期行不计进总进度', () => {
    const view = activeDockViewOf([memberRow], []);
    expect([view.items.length, view.progress.total]).toEqual([1, 0]);
  });

  it('artifact 与 tool 不进面板', () => {
    const rows: readonly GuiRow[] = [
      { id: 'artifact-1', kind: 'artifact', seq: 1, frozen: false, name: '报告.md' },
      { id: 'tool-1', kind: 'tool', seq: 2, frozen: false, name: 'Read' },
    ];
    expect(activeDockViewOf(rows, []).items).toEqual([]);
  });
});
