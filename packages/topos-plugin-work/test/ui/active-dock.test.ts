/**
 * 活跃条目从转录行**派生**，不是第二份状态（design.md D1）。
 *
 * 判据两条都要成立：`kind ∈ {task, subagent, member, workflow}`，且 `status` 不是
 * 终态（复用 `process-names.ts` 的 `isDoneStatus`，不另写状态表）。`status` 缺席
 * 算未完成——见 `openspec/changes/topos-active-dock/specs/topos-desktop/spec.md`
 * 「活跃条目从转录行派生」一节。
 */
import { describe, expect, it } from 'vitest';

import { activeDockItemsOf } from '@/../test/ui/fixtures/dock.js';
import { processState } from '@/ui/view-helpers.js';
import type { GuiRow } from '@/../test/ui/fixtures/dock.js';

function rowOf(overrides: Partial<GuiRow> & Pick<GuiRow, 'id' | 'kind'>): GuiRow {
  return { seq: 1, frozen: false, ...overrides };
}

describe('活跃条目从转录行派生', () => {
  it('未完成的工作项进面板', () => {
    const rows: readonly GuiRow[] = [
      rowOf({
        id: '@topos/plugin-work:task:w1',
        kind: 'task',
        preview: '跑构建',
        status: 'in_progress',
      }),
    ];
    const items = activeDockItemsOf(rows);
    expect(items.map((item) => item.rowId)).toEqual(['@topos/plugin-work:task:w1']);
  });

  it('转成终态的工作项移出面板', () => {
    const rows: readonly GuiRow[] = [
      rowOf({
        id: '@topos/plugin-work:task:w1',
        kind: 'task',
        preview: '跑构建',
        status: 'completed',
      }),
    ];
    expect(activeDockItemsOf(rows)).toEqual([]);
  });

  it('failed / interrupted 同样算终态，移出面板', () => {
    const rows: readonly GuiRow[] = [
      rowOf({ id: 'subagent-a', kind: 'subagent', name: 'researcher', status: 'failed' }),
      rowOf({ id: 'subagent-b', kind: 'subagent', name: 'planner', status: 'interrupted' }),
    ];
    expect(activeDockItemsOf(rows)).toEqual([]);
  });

  it('status 缺席照样进面板——刚开始还没报状态的行藏起来比多显示一条糟', () => {
    const rows: readonly GuiRow[] = [
      rowOf({ id: 'subagent-a', kind: 'subagent', name: 'researcher' }),
    ];
    const items = activeDockItemsOf(rows);
    expect(items.map((item) => item.rowId)).toEqual(['subagent-a']);
    expect(items[0]?.statusLabel).toBeUndefined();
  });

  it('artifact 与 tool 不进面板', () => {
    const rows: readonly GuiRow[] = [
      rowOf({ id: 'artifact-1', kind: 'extension', name: '报告.md' }),
      rowOf({ id: 'tool-1', kind: 'tool', name: 'Read' }),
    ];
    expect(activeDockItemsOf(rows)).toEqual([]);
  });

  it('member 与 workflow 同样按这两条判据收录', () => {
    const rows: readonly GuiRow[] = [
      rowOf({ id: 'member-1', kind: 'member', name: '侦查手', status: 'running' }),
      rowOf({ id: 'workflow-1', kind: 'workflow', name: '发布流程', status: 'done' }),
    ];
    const items = activeDockItemsOf(rows);
    expect(items.map((item) => item.rowId)).toEqual(['member-1']);
  });

  it('条目顺序与转录里出现的顺序一致', () => {
    const rows: readonly GuiRow[] = [
      rowOf({ id: '@topos/plugin-work:task:w2', kind: 'task', preview: '第二件', status: 'todo' }),
      rowOf({
        id: '@topos/plugin-work:task:w1',
        kind: 'task',
        preview: '第一件',
        status: 'in_progress',
      }),
    ];
    expect(activeDockItemsOf(rows).map((item) => item.rowId)).toEqual([
      '@topos/plugin-work:task:w2',
      '@topos/plugin-work:task:w1',
    ]);
  });

  it('状态词与卡片上的说法一致——都走 processState，不新造措辞', () => {
    const rows: readonly GuiRow[] = [
      rowOf({
        id: '@topos/plugin-work:task:w1',
        kind: 'task',
        preview: '等审批',
        status: 'blocked',
      }),
    ];
    const items = activeDockItemsOf(rows);
    expect(items[0]?.statusLabel).toBe(processState('blocked'));
  });

  it('assignee === job 的工作项原样带出 assignee，供面板判断要不要标"后台"', () => {
    const rows: readonly GuiRow[] = [
      rowOf({
        id: '@topos/plugin-work:task:w1',
        kind: 'task',
        preview: '跑构建',
        status: 'in_progress',
        assignee: 'job',
      }),
      rowOf({
        id: '@topos/plugin-work:task:w2',
        kind: 'task',
        preview: '记一笔',
        status: 'in_progress',
        assignee: 'self',
      }),
    ];
    const items = activeDockItemsOf(rows);
    expect(items.map((item) => item.assignee)).toEqual(['job', 'self']);
  });
});
