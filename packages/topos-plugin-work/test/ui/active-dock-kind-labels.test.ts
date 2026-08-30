/**
 * **类别那一格的词，一个都不是这里新造的。**
 *
 * 卡片语法给四类各留了一格「这是什么」（`DockItem.kindLabel`）。它有两条约束，
 * 这份用例各钉一条：
 *
 *  1. **四类都填得出，且四类互不相同**——一格四类共用却分不开四类，等于没有这一格。
 *  2. **词是从既有的两张表逐字取的**，不是面板自己发明的第三份措辞
 *     （`active-dock.ts` 头一段的纪律原话：「面板不新造任何一个词」）。
 *     `member` 那一档尤其要紧：它必须与 `ASSIGNEE_LABELS['topos.team.member']`
 *     **逐字相同**，因为面板靠这两句话比对去重（成员项的执行者恒为「团队成员」，
 *     两格若一个写「成员」一个写「团队成员」，去重比不出来，同一张卡上会读到两遍）。
 *
 * 判据落在「两处对拍」而不是断言某个字面量（`topos/no-presentation-assertion`）：
 * 表里的词改了，这份用例跟着改，不会无理由地红；而其中一处漂了，它当场红。
 */
import { describe, expect, it } from 'vitest';

import { activeDockViewOf } from '@/../test/ui/fixtures/dock.js';
import { ASSIGNEE_LABELS, PROCESS_KIND_LABELS } from '@/../test/ui/fixtures/dock.js';
import type { GuiRow } from '@/../test/ui/fixtures/dock.js';
import type { WorkItemView } from '@topos/core/protocol';

function rowOf(overrides: Partial<GuiRow> & Pick<GuiRow, 'id' | 'kind'>): GuiRow {
  return { seq: 1, frozen: false, status: 'running', ...overrides };
}

function itemOf(overrides: Partial<WorkItemView> & { readonly id: string }): WorkItemView {
  return {
    title: `工作项 ${overrides.id}`,
    status: 'in_progress',
    scope: 'session',
    assignee: 'self',
    ...overrides,
  };
}

/** 四类各一条，按 `activeDockViewOf` 里出现的顺序取回它们的 `kindLabel`。 */
function labelsOfFourKinds(): Record<string, string | undefined> {
  const rows: readonly GuiRow[] = [
    rowOf({
      id: '@topos/plugin-work:task:t1',
      kind: 'task',
      preview: '注册插件',
      status: 'in_progress',
    }),
    rowOf({ id: 'subagent-s1', kind: 'subagent', name: 'researcher' }),
    rowOf({ id: 'member::侦查手::m1', kind: 'member', name: '侦查手', expert: 'researcher' }),
    rowOf({ id: 'workflow-1', kind: 'workflow', name: '发布流程' }),
  ];
  const items = activeDockViewOf(rows, []).items;
  return Object.fromEntries(items.map((item) => [item.kind, item.kindLabel]));
}

describe('活动面板：四类的类别词', () => {
  it('四类各填得出一格，且互不相同——分不开四类等于没有这一格', () => {
    const labels = labelsOfFourKinds();
    const values = Object.values(labels);
    expect(Object.keys(labels).sort()).toEqual(['member', 'subagent', 'task', 'workflow']);
    expect(values.filter((value) => value !== undefined && value !== '')).toHaveLength(4);
    expect(new Set(values).size).toBe(4);
  });

  it('子代理与流程两档逐字取自 PROCESS_KIND_LABELS，不新造措辞', () => {
    const labels = labelsOfFourKinds();
    expect([labels['subagent'], labels['workflow']]).toEqual([
      PROCESS_KIND_LABELS['subagent'],
      PROCESS_KIND_LABELS['workflow'],
    ]);
  });

  /**
   * 这一条守的是**去重比得出来**：面板把类别与执行者两格逐字比对，重了就只留一格。
   * 一旦这里退回 `PROCESS_KIND_LABELS.member`（「成员」），比对失效，成员卡上会同时
   * 出现「成员」与「团队成员」。
   */
  it('团队成员那一档逐字等于执行者表里的同一句话', () => {
    expect(labelsOfFourKinds()['member']).toBe(ASSIGNEE_LABELS['topos.team.member']);
  });

  it('这条会话没建过行的那一档（只在工作项树上）同样填得出类别', () => {
    const items = activeDockViewOf([], [itemOf({ id: 'w-9', scope: 'workspace' })]).items;
    expect(items.map((item) => [item.kind, item.kindLabel])).toEqual([
      ['task', labelsOfFourKinds()['task']],
    ]);
  });

  /**
   * 状态那枚徽章的色调要按状态取（`taskToneOf`），因此派生层必须把**状态枚举**原样带上，
   * 而不是只留一个中文词——从措辞反查颜色等于在界面层新建一张表。
   */
  it('状态枚举原样带出，供面板算徽章色调', () => {
    const rows: readonly GuiRow[] = [
      rowOf({ id: '@topos/plugin-work:task:t1', kind: 'task', status: 'blocked' }),
    ];
    expect(activeDockViewOf(rows, []).items[0]?.status).toBe('blocked');
  });
});
