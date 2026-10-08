import { describe, expect, it } from 'vitest';

import {
  disabledFootnoteOf,
  inspectorLayoutOf,
  inspectorSectionKey,
  type InspectorSectionStatus,
} from '@/app/composition/inspector-sections-model.js';
import type { PluginInspectorSurface } from '@/features/capabilities/data/plugin-catalog.js';

function surface(
  pluginId: string,
  id: string,
  order: number,
  visibleWhen: 'always' | 'when-active',
  pluginState: PluginInspectorSurface['pluginState'] = 'active',
): PluginInspectorSurface {
  return {
    pluginId,
    pluginState,
    id,
    title: id,
    icon: 'list',
    slot: 'conversation-inspector',
    layout: 'inline',
    lifecycle: 'runtime',
    order,
    visibleWhen,
    topics: [],
  };
}

function statuses(
  entries: ReadonlyArray<readonly [PluginInspectorSurface, InspectorSectionStatus]>,
): ReadonlyMap<string, InspectorSectionStatus> {
  return new Map(entries.map(([one, status]) => [inspectorSectionKey(one), status]));
}

const NONE = new Map<string, string>();

describe('检视分区编排', () => {
  it('按 order 升序与 App 自带分区交错，同序按不透明键字典序', () => {
    const late = surface('@fixture/b', 'late', 250, 'always');
    const tieB = surface('@fixture/b', 'tie', 150, 'always');
    const tieA = surface('@fixture/a', 'tie', 150, 'always');
    const layout = inspectorLayoutOf({
      surfaces: [late, tieB, tieA],
      statuses: new Map(),
      natives: [
        { key: 'tasks', order: 100 },
        { key: 'artifacts', order: 200 },
      ],
      seen: NONE,
    });

    expect(
      layout.entries.map((entry) =>
        entry.kind === 'native' ? entry.key : `${entry.surface.pluginId}/${entry.surface.id}`,
      ),
    ).toEqual(['tasks', '@fixture/a/tie', '@fixture/b/tie', 'artifacts', '@fixture/b/late']);
  });

  it('when-active 分区在自报有内容前不占版面，自报无内容后移除；always 始终占位', () => {
    const lazy = surface('@fixture/a', 'lazy', 100, 'when-active');
    const fixed = surface('@fixture/a', 'fixed', 200, 'always');
    const visibility = (status: InspectorSectionStatus) =>
      inspectorLayoutOf({
        surfaces: [lazy, fixed],
        statuses: statuses([[lazy, status]]),
        natives: [],
        seen: NONE,
      }).entries.map((entry) => entry.kind === 'section' && entry.visible);

    expect(visibility({ phase: 'loading' })).toEqual([false, true]);
    expect(visibility({ phase: 'ready', active: true })).toEqual([true, true]);
    expect(visibility({ phase: 'ready', active: false })).toEqual([false, true]);
  });

  it('失败态不受 visibleWhen 约束', () => {
    const lazy = surface('@fixture/a', 'lazy', 100, 'when-active');
    const layout = inspectorLayoutOf({
      surfaces: [lazy],
      statuses: statuses([[lazy, { phase: 'failed' }]]),
      natives: [],
      seen: NONE,
    });
    expect(layout.entries).toEqual([expect.objectContaining({ visible: true })]);
    expect(layout.empty).toBe(false);
  });

  it('仍有分区未答复且无一可见时显示一组占位，不提前显示全局空态', () => {
    const lazy = surface('@fixture/a', 'lazy', 100, 'when-active');
    const pending = inspectorLayoutOf({
      surfaces: [lazy],
      statuses: new Map(),
      natives: [],
      seen: NONE,
    });
    const answered = inspectorLayoutOf({
      surfaces: [lazy],
      statuses: statuses([[lazy, { phase: 'ready', active: false }]]),
      natives: [],
      seen: NONE,
    });

    expect([pending.pending, pending.empty]).toEqual([true, false]);
    expect([answered.pending, answered.empty]).toEqual([false, true]);
  });

  it('App 自带分区可见时既不占位也不空', () => {
    const lazy = surface('@fixture/a', 'lazy', 100, 'when-active');
    const layout = inspectorLayoutOf({
      surfaces: [lazy],
      statuses: new Map(),
      natives: [{ key: 'tasks', order: 100 }],
      seen: NONE,
    });
    expect([layout.pending, layout.empty]).toEqual([false, false]);
  });

  it('停用插件的分区不挂载；只有本次打开期间见过的才进停用脚注', () => {
    const gone = surface('@fixture/a', 'gone', 100, 'always', 'disabled');
    const never = surface('@fixture/b', 'never', 200, 'always', 'disabled');
    const layout = inspectorLayoutOf({
      surfaces: [gone, never],
      statuses: new Map(),
      natives: [],
      seen: new Map([[inspectorSectionKey(gone), '团队']]),
    });

    expect(layout.entries).toEqual([]);
    expect(layout.disabledTitles).toEqual(['团队']);
    expect(layout.empty).toBe(true);
  });

  it('重新启用后从停用脚注中撤下', () => {
    const back = surface('@fixture/a', 'back', 100, 'always');
    const layout = inspectorLayoutOf({
      surfaces: [back],
      statuses: new Map(),
      natives: [],
      seen: new Map([[inspectorSectionKey(back), '团队']]),
    });
    expect(layout.disabledTitles).toEqual([]);
  });

  it('停用脚注没有停用分区时不出现，有则逐个点名', () => {
    expect(disabledFootnoteOf([])).toBeNull();
    const many = disabledFootnoteOf(['团队', '产出']) ?? '';
    expect(['团队', '产出'].every((title) => many.includes(title))).toBe(true);
  });
});
