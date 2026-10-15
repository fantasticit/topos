/**
 * **归堆是纯函数，就在它自己那一层钉住。**
 *
 * 走组件那一层也测得出"屏幕上有几张卡"，但那条路上隔着窗口截断、表面过滤、
 * 折叠默认值——归堆规则被改坏时，红的可能是别的原因，也可能因为别处兜住了而不红。
 * 这里直接问：**连着的并成一堆，隔开的不并**（硬切 C6 之后归堆的是实时卡实例，判据一样）。
 */
import { describe, expect, it } from 'vitest';

import { groupInstances } from '@/features/conversation/model/transcript/transcript-groups.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

function row(id: string, kind: GuiRow['kind']): GuiRow {
  return { id, kind, seq: 1, frozen: false };
}

/** 一张同组的实时卡实例行（同一 owner、同一界面、同一组键）。 */
function card(id: string): GuiRow {
  return {
    ...row(id, 'view'),
    pluginOwner: '@fixture/roster',
    viewInstance: { surface: 'cards', group: 'g', payload: {} },
  } as GuiRow;
}

/** 每一段的形状：单行给它的 id，成堆的给一串 id。 */
function shapeOf(entries: readonly (GuiRow | readonly GuiRow[])[]): readonly (string | string[])[] {
  return entries.map((entry) =>
    Array.isArray(entry) ? (entry as GuiRow[]).map((one) => one.id) : (entry as GuiRow).id,
  );
}

describe('连着的同组实例并成一堆', () => {
  it('中间隔了别的行就是两堆，不是一堆', () => {
    const grouped = groupInstances([card('m1'), card('m2'), row('t1', 'text'), card('m3')]);

    expect(shapeOf(grouped)).toEqual([['m1', 'm2'], 't1', ['m3']]);
  });

  it('实例不许并进旁边那张普通插件卡里——两张卡画的是两件事', () => {
    const grouped = groupInstances([row('v1', 'view'), card('m1'), card('m2')]);

    expect(shapeOf(grouped)).toEqual(['v1', ['m1', 'm2']]);
  });
});
