/**
 * 活动面板里**过渡期的那两类行**（子代理 / 团队成员，`active-dock-legacy.ts`，C5 / C6 删除）：
 * 身份从转录行来，状态、执行者与依赖从工作项树来。
 *
 * 工作项自己那一档已经迁成 owner 的活动描述符（硬切 C4），它的规则由工作项插件
 * 的用例钉住；通用投影的契约见 `activity/active-dock.test.ts`。这里只留过渡期两类仍由平台
 * 从树上算的那部分。
 */
import { describe, expect, it } from 'vitest';

import {
  activeDockViewOf,
  type DockItem,
} from '@/features/conversation/model/activity/active-dock.js';
import type { LegacyDockItem } from '@/features/conversation/model/activity/active-dock-legacy.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { processState } from '@/shared/lib/process-names.js';
import type { WorkItemView } from '@topos/plugin-work/wire';

function itemOf(overrides: Partial<WorkItemView> & { readonly id: string }): WorkItemView {
  return {
    title: `任务 ${overrides.id}`,
    status: 'pending',
    scope: 'session',
    assignee: 'topos.team.member',
    ...overrides,
  };
}

function rowOf(overrides: Partial<GuiRow> & Pick<GuiRow, 'id' | 'kind'>): GuiRow {
  return { seq: 1, frozen: false, ...overrides };
}

/** 成员行：标识里嵌着工作项标识（`member::<成员名>::<id>`）。 */
function memberRowOf(workId: string, status = 'running'): GuiRow {
  return rowOf({ id: `member::侦查手::${workId}`, kind: 'member', name: '侦查手', status });
}

function legacyOf(items: readonly DockItem[], rowId: string): LegacyDockItem | undefined {
  const found = items.find((item) => item.rowId === rowId);
  return found === undefined || found.kind === 'activity' ? undefined : found;
}

describe('过渡期行：转录行与树上同一项对齐，一项只出一行', () => {
  it('成员行、子代理行各自与树上同一项合并，不重复；身份仍从转录行来', () => {
    const tree = [
      itemOf({ id: 'm1', status: 'in_progress' }),
      itemOf({ id: 's1', status: 'in_progress', assignee: 'topos.subagent' }),
    ];
    const rows = [
      memberRowOf('m1'),
      rowOf({ id: 'subagent-s1', kind: 'subagent', name: 'researcher', status: 'running' }),
    ];
    const items = activeDockViewOf(rows, tree).items;
    expect(
      items.map((item) => (item.kind === 'activity' ? [] : [item.kind, item.name, item.workId])),
    ).toEqual([
      ['member', '侦查手', 'm1'],
      ['subagent', 'researcher', 's1'],
    ]);
  });

  it('转录行还写着进行中、树上已经收尾：这一行整个不出现', () => {
    expect(
      activeDockViewOf([memberRowOf('m1')], [itemOf({ id: 'm1', status: 'done' })]).items,
    ).toEqual([]);
  });

  it('两边都没收尾但说法不同时，状态词报的是树上那一份', () => {
    const items = activeDockViewOf(
      [memberRowOf('m1')],
      [itemOf({ id: 'm1', status: 'blocked' })],
    ).items;
    expect(legacyOf(items, 'member::侦查手::m1')?.statusLabel).toBe(processState('blocked'));
  });

  it('树上那一项的执行者盖过转录行的旧值', () => {
    const row = { ...memberRowOf('m1'), assignee: 'member' };
    const items = activeDockViewOf([row], [itemOf({ id: 'm1', status: 'in_progress' })]).items;
    expect(legacyOf(items, row.id)?.assignee).toBe('topos.team.member');
  });

  it.each(['failed', 'interrupted'])('没有树时按转录行的状态判收尾：%s 移出面板', (status) => {
    const rows = [rowOf({ id: 'subagent-a', kind: 'subagent', name: 'researcher', status })];
    expect(activeDockViewOf(rows, []).items).toEqual([]);
  });

  it('status 缺席照样进面板，且不摆状态徽章', () => {
    const rows = [rowOf({ id: 'subagent-a', kind: 'subagent', name: 'researcher' })];
    const items = activeDockViewOf(rows, []).items;
    expect(items.map((item) => item.rowId)).toEqual(['subagent-a']);
    expect(legacyOf(items, 'subagent-a')?.statusLabel).toBeUndefined();
  });
});

describe('过渡期行：依赖的呈现', () => {
  const depsOf = (tree: readonly WorkItemView[], id = 't3') =>
    legacyOf(activeDockViewOf([memberRowOf(id)], tree).items, `member::侦查手::${id}`)?.depends;

  it('多前置汇合：count 是声明的条数，pending 是其中还没 done 的', () => {
    const tree = [
      itemOf({ id: 't1', title: '收集资料', status: 'done' }),
      itemOf({ id: 't2', title: '整理提纲', status: 'in_progress' }),
      itemOf({
        id: 't3',
        status: 'blocked',
        dependsOn: ['t1', 't2'],
        blocked: { kind: 'awaiting-dependency', ref: 't2' },
      }),
    ];
    expect(depsOf(tree)).toEqual({ count: 2, pending: 1, waitingFor: '整理提纲' });
  });

  it('等的是 blocked.ref 指的那一项，不是声明里的头一个', () => {
    const tree = [
      itemOf({ id: 't1', title: '收集资料' }),
      itemOf({ id: 't2', title: '整理提纲' }),
      itemOf({
        id: 't3',
        status: 'blocked',
        dependsOn: ['t1', 't2'],
        blocked: { kind: 'awaiting-dependency', ref: 't2' },
      }),
    ];
    expect(depsOf(tree)?.waitingFor).toBe('整理提纲');
  });

  it('没有 blocked.ref 时退到声明里第一个还没 done 的', () => {
    const tree = [
      itemOf({ id: 't1', title: '收集资料', status: 'done' }),
      itemOf({ id: 't2', title: '整理提纲' }),
      itemOf({ id: 't3', status: 'in_progress', dependsOn: ['t1', 't2'] }),
    ];
    expect(depsOf(tree)?.waitingFor).toBe('整理提纲');
  });

  it('老项只有 blocked.ref：算作单前置一条连线', () => {
    const tree = [
      itemOf({ id: 't1', title: '收集资料' }),
      itemOf({ id: 't3', status: 'blocked', blocked: { kind: 'awaiting-dependency', ref: 't1' } }),
    ];
    expect(depsOf(tree)).toEqual({ count: 1, pending: 1, waitingFor: '收集资料' });
  });

  it.each(['awaiting-user', 'awaiting-approval', 'awaiting-quota'])(
    '受阻类别是 %s 时不画依赖——那个 ref 不是工作项标识',
    (kind) => {
      expect(
        depsOf([itemOf({ id: 't3', status: 'blocked', blocked: { kind, ref: 'req-42' } })]),
      ).toBeUndefined();
    },
  );

  it('悬空的前置算未满足，且不把不透明标识摆上屏', () => {
    expect(depsOf([itemOf({ id: 't3', dependsOn: ['已经不在树上的那一项'] })])).toEqual({
      count: 1,
      pending: 1,
    });
  });

  it('前置全 done 的项不摆依赖那一格', () => {
    const tree = [
      itemOf({ id: 't1', status: 'done' }),
      itemOf({ id: 't2', status: 'done' }),
      itemOf({ id: 't3', status: 'in_progress', dependsOn: ['t1', 't2'] }),
    ];
    expect(depsOf(tree)).toBeUndefined();
  });

  it('被豁免的前置不再挡人；豁免的是别的约束时照旧挡人', () => {
    const waived = (constraint: 'required' | 'awaiting-dependency') => [
      itemOf({
        id: 't1',
        title: '收集资料',
        status: 'failed',
        waivers: [{ constraint, reason: '合成理由' }],
      }),
      itemOf({ id: 't3', dependsOn: ['t1'] }),
    ];
    expect(depsOf(waived('awaiting-dependency'))).toBeUndefined();
    expect(depsOf(waived('required'))).toEqual({ count: 1, pending: 1, waitingFor: '收集资料' });
  });

  it('声明全 done 而运行时仍说它卡着：这一格不许整个消失', () => {
    const tree = [
      itemOf({ id: 't1', title: '收集资料', status: 'done' }),
      itemOf({ id: 't2', title: '整理提纲', status: 'done' }),
      itemOf({
        id: 't3',
        status: 'blocked',
        dependsOn: ['t1', 't2'],
        blocked: { kind: 'awaiting-dependency', ref: 't2' },
      }),
    ];
    expect(depsOf(tree)).toEqual({ count: 2, pending: 1, waitingFor: '整理提纲' });
  });
});
