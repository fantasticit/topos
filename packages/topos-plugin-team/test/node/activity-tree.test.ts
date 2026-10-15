/**
 * 团队活动分区那棵工作项树：本会话**实际涉及**的项——会话级的项、有成员卡的项，以及两者沿
 * 父子（双向）、前置依赖与「等前置」阻塞（单向）的闭包。工作区基线本身不代表参与。
 */
import { describe, expect, it } from 'vitest';

import type { WorkItemView } from '@topos/plugin-work/wire';

import { involvedWorkTreeOf } from '@/node/activity-tree.js';

function item(id: string, extra: Partial<WorkItemView> = {}): WorkItemView {
  return {
    id,
    title: id,
    status: 'pending',
    scope: 'workspace',
    assignee: 'self',
    ...extra,
  } as WorkItemView;
}

const ids = (tree: readonly WorkItemView[]) => tree.map((one) => one.id);

describe('involvedWorkTreeOf', () => {
  it('没有会话级的项也没有卡时一项都不列：工作区基线不代表参与', () => {
    expect(involvedWorkTreeOf([item('a'), item('b', { parentId: 'a' })], new Set())).toEqual([]);
  });

  it('会话级的项带出完整父子树（向上与向下），保持原顺序', () => {
    const tree = [
      item('root'),
      item('mid', { parentId: 'root' }),
      item('leaf', { parentId: 'mid', scope: 'session' }),
      item('sibling', { parentId: 'root' }),
      item('stranger'),
    ];

    expect(ids(involvedWorkTreeOf(tree, new Set()))).toEqual(['root', 'mid', 'leaf', 'sibling']);
  });

  it('有卡的项沿前置依赖与「等前置」阻塞带出被依赖的项，但不反向带出依赖它的项', () => {
    const tree = [
      item('dep'),
      item('blocker'),
      item('card', {
        dependsOn: ['dep'],
        blocked: { kind: 'awaiting-dependency', ref: 'blocker' },
      } as Partial<WorkItemView>),
      item('downstream', { dependsOn: ['card'] }),
      item('other-block', { blocked: { kind: 'awaiting-user' } } as Partial<WorkItemView>),
    ];

    expect(ids(involvedWorkTreeOf(tree, new Set(['card'])))).toEqual(['dep', 'blocker', 'card']);
  });
});
