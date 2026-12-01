/**
 * **执行者的展示身份与并发键是两栏**（`meyli-session-engines` P0-C，诊断 E1/E2）。
 *
 * `ExtensionAssignee.ref` 是并发键：同一个 `ref` 一次只承接一项。把执行者的档案引用塞进去，
 * 同一位执行者的并行任务就会互相阻塞（E2）。展示身份因此另起一栏 `performer`：它上线、
 * 进任务列表标签、参与增量比较，但**不参与闸门**。
 *
 * 本文件只用自造的 `extKind`，不认识任何具体执行者。
 */
import { describe, expect, it } from 'vitest';

import { workActivityDisplayOf, workCardDisplayOf } from '@/presentation';
import { workItemViewOf } from '@/publish';
import { applyWorkOperation, applyWorkOperations } from '@/tree';
import type { WorkAssignee, WorkItem } from '@/types';
import type { WorkItemView } from '@/wire';
import { diffWorkItemViews } from '@/wire';

function performed(ref: string, label: string): WorkAssignee {
  return { kind: 'extension', extKind: 'test.performer', performer: { ref, label }, params: {} };
}

function item(id: string, over: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    title: `任务 ${id}`,
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
    ...over,
  };
}

function seed(items: readonly WorkItem[]): readonly WorkItem[] {
  const result = applyWorkOperations(
    [],
    items.map((one) => ({ kind: 'create', item: one }) as const),
  );
  if (!result.ok) {
    throw new Error(`铺设失败：${result.code}`);
  }
  return result.items;
}

describe('展示身份不参与并发', () => {
  it('两个父项下各一项、展示身份相同且都没有并发键，可以同时进行中', () => {
    const items = seed([
      item('left'),
      item('right'),
      item('a', { parentId: 'left', assignee: performed('p-1', '同名') }),
      item('b', { parentId: 'right', assignee: performed('p-1', '同名') }),
    ]);
    const first = applyWorkOperation(items, { kind: 'update', id: 'a', status: 'in_progress' });
    expect(first.ok).toBe(true);
    const second = applyWorkOperation(first.ok ? first.items : items, {
      kind: 'update',
      id: 'b',
      status: 'in_progress',
    });
    expect(second.ok).toBe(true);
  });
});

describe('展示身份上线', () => {
  const viewOf = (performer: { ref: string; label: string } | undefined): WorkItemView =>
    workItemViewOf(
      item('w1', {
        assignee: {
          kind: 'extension',
          extKind: 'test.performer',
          params: {},
          ...(performer === undefined ? {} : { performer }),
        },
      }),
    );

  it('信封带展示身份就投影出来，与派发键和并发键各是一栏', () => {
    const view = viewOf({ ref: 'p-1', label: '档案甲' });
    expect(view.performer).toEqual({ ref: 'p-1', label: '档案甲' });
    expect(view.assignee).toBe('test.performer');
    expect(Object.hasOwn(view, 'assigneeRef')).toBe(false);
  });

  it('空缺或空串一个字都不写', () => {
    expect(Object.hasOwn(viewOf(undefined), 'performer')).toBe(false);
    expect(Object.hasOwn(viewOf({ ref: '', label: '档案甲' }), 'performer')).toBe(false);
    expect(Object.hasOwn(viewOf({ ref: 'p-1', label: '' }), 'performer')).toBe(false);
  });

  it('只改展示身份也是一次变化，改没了同样是变化', () => {
    const base = viewOf({ ref: 'p-1', label: '同名' });
    expect(diffWorkItemViews([base], [viewOf({ ref: 'p-2', label: '同名' })]).changed).toHaveLength(
      1,
    );
    expect(diffWorkItemViews([base], [viewOf({ ref: 'p-1', label: '改名' })]).changed).toHaveLength(
      1,
    );
    expect(diffWorkItemViews([base], [viewOf(undefined)]).changed).toHaveLength(1);
    expect(
      diffWorkItemViews([base], [viewOf({ ref: 'p-1', label: '同名' })]).changed,
    ).toBeUndefined();
  });
});

describe('任务列表标签取自展示身份', () => {
  const view = (id: string, performer?: { ref: string; label: string }): WorkItemView => ({
    id,
    title: `任务 ${id}`,
    status: 'in_progress',
    scope: 'session',
    assignee: 'test.performer',
    ...(performer === undefined ? {} : { performer }),
  });

  const tagParts = (tag: unknown): { label?: string; tone?: string } =>
    typeof tag === 'object' && tag !== null ? (tag as { label?: string; tone?: string }) : {};

  it('清单卡与活动面板的执行者标签来自同一个展示身份字段', () => {
    const one = view('w1', { ref: 'p-a', label: '档案甲' });
    const two = view('w2', { ref: 'p-b', label: '档案乙' });
    const card = workCardDisplayOf({ runId: 'r', items: [one, two], tree: [one, two], live: true });
    const block = card.blocks?.[0];
    const labels =
      block?.kind === 'items' ? block.items.map((entry) => tagParts(entry.tags?.[0]).label) : [];
    expect(labels).toEqual([one.performer?.label, two.performer?.label]);
    expect(tagParts(workActivityDisplayOf(one, [one], true).activity?.tags?.[0]).label).toBe(
      one.performer?.label,
    );
  });

  it('没有展示身份的项维持派发键那一档标签', () => {
    const bare = view('w1');
    const withIdentity = view('w2', { ref: 'p-a', label: '档案甲' });
    const tagOf = (one: WorkItemView) =>
      tagParts(workActivityDisplayOf(one, [one], true).activity?.tags?.[0]);
    expect(tagOf(bare).label).toBeDefined();
    expect(tagOf(bare).label).not.toBe(withIdentity.performer?.label);
    expect(tagOf(withIdentity).tone).toBe(tagOf(bare).tone);
  });
});
