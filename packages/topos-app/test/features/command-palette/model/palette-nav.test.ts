import { describe, expect, it } from 'vitest';

import {
  escapeStep,
  flattenItems,
  jumpGroup,
  moveSelection,
} from '@/features/command-palette/model/palette-nav.js';
import type { PaletteGroup, PaletteItem } from '@/features/command-palette/model/palette-types.js';

function item(id: string, disabledReason?: string): PaletteItem {
  return { id, kind: 'command', title: id, disabledReason, action: { type: 'new-task' } };
}

const groups: readonly PaletteGroup[] = [
  { id: 'task', title: '任务', items: [item('a'), item('b')] },
  { id: 'command', title: '命令', items: [item('c', '当前没有正在执行的任务'), item('d')] },
];
const extras: readonly PaletteItem[] = [item('e')];
const items = flattenItems(groups, extras);

describe('面板内的键盘移动', () => {
  it('吸底那一组也在方向键的行程里，排在最后', () => {
    expect(items.map((one) => one.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('还没有选中行时，向下选第一条，向上选最后一条', () => {
    expect(moveSelection(items, undefined, 1)).toBe('a');
    expect(moveSelection(items, undefined, -1)).toBe('e');
  });

  it('禁用的行照样停得住——它要能被读屏读到，只是回车不生效', () => {
    expect(moveSelection(items, 'b', 1)).toBe('c');
  });

  it('到头不回绕', () => {
    expect(moveSelection(items, 'e', 1)).toBe('e');
    expect(moveSelection(items, 'a', -1)).toBe('a');
  });

  it('跨组跳到下一组或上一组的第一行，到头停住', () => {
    expect(jumpGroup(groups, extras, 'a', 1)).toBe('c');
    expect(jumpGroup(groups, extras, 'c', 1)).toBe('e');
    expect(jumpGroup(groups, extras, 'e', 1)).toBe('e');
    expect(jumpGroup(groups, extras, 'd', -1)).toBe('a');
    expect(jumpGroup(groups, extras, 'a', -1)).toBe('a');
  });
});

describe('Esc 逐层退出', () => {
  it('一层一次，按动作表、慢查询、输入、面板的顺序', () => {
    const state = { actionsOpen: true, pending: true, query: '绩效' };
    expect(escapeStep(state)).toBe('close-actions');
    expect(escapeStep({ ...state, actionsOpen: false })).toBe('cancel-pending');
    expect(escapeStep({ ...state, actionsOpen: false, pending: false })).toBe('clear-query');
    expect(escapeStep({ actionsOpen: false, pending: false, query: '' })).toBe('close');
  });

  it('只有空白的输入等于没有输入，直接关面板', () => {
    expect(escapeStep({ actionsOpen: false, pending: false, query: '   ' })).toBe('close');
  });
});
