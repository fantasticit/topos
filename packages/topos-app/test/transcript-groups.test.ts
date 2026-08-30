/**
 * **归堆是纯函数，就在它自己那一层钉住。**
 *
 * 走组件那一层也测得出"屏幕上有几张卡"，但那条路上隔着窗口截断、表面过滤、
 * 折叠默认值——归堆规则被改坏时，红的可能是别的原因，也可能因为别处兜住了而不红。
 * 这里直接问：**连着的并成一堆，隔开的不并**。
 */
import { describe, expect, it } from 'vitest';

import { groupExtensionRows } from '@/ui-row-surface.js';
import type { GuiRow } from '@/transcript-model.js';

function row(id: string, kind: 'member' | 'task' | 'text' | 'notice'): GuiRow {
  return kind === 'member' || kind === 'task'
    ? { id, kind: 'extension', extensionOwner: kind, extensionGroup: kind, seq: 1, frozen: false }
    : { id, kind, seq: 1, frozen: false };
}

/** 每一段的形状：单行给它的 id，成堆的给一串 id。 */
function shapeOf(entries: readonly (GuiRow | readonly GuiRow[])[]): readonly (string | string[])[] {
  return entries.map((entry) =>
    Array.isArray(entry) ? (entry as GuiRow[]).map((one) => one.id) : (entry as GuiRow).id,
  );
}

describe('连着的成员并成一次派活', () => {
  it('中间隔了别的行就是两次派活，不是一堆', () => {
    const grouped = groupExtensionRows([
      row('m1', 'member'),
      row('m2', 'member'),
      row('t1', 'text'),
      row('m3', 'member'),
    ]);

    expect(shapeOf(grouped)).toEqual([['m1', 'm2'], 't1', ['m3']]);
  });

  it('成员不许并进旁边那堆任务里——两张卡画的是两件事', () => {
    const grouped = groupExtensionRows([row('w1', 'task'), row('m1', 'member')]);

    expect(shapeOf(grouped)).toEqual([['w1'], ['m1']]);
  });
});

describe('连着的任务并成一份清单', () => {
  it('隔开的两段各是各的清单', () => {
    const grouped = groupExtensionRows([
      row('w1', 'task'),
      row('w2', 'task'),
      row('n1', 'notice'),
      row('w3', 'task'),
    ]);

    expect(shapeOf(grouped)).toEqual([['w1', 'w2'], 'n1', ['w3']]);
  });
});
