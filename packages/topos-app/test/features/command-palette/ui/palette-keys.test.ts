import { describe, expect, it, vi } from 'vitest';

import {
  paletteKeyHandler,
  type PaletteKeyActions,
  type PaletteKeyState,
} from '@/features/command-palette/ui/palette-keys.js';
import type { PaletteItem } from '@/features/command-palette/model/palette-types.js';
import { DEFAULT_APP_SHORTCUTS } from '@/features/preferences/model/index.js';

const row: PaletteItem = {
  id: 'task:s-1',
  kind: 'task',
  title: '季度绩效评语汇总',
  action: { type: 'open-session', sessionId: 's-1' },
};

function stateOf(overrides: Partial<PaletteKeyState> = {}): PaletteKeyState {
  return {
    shortcuts: DEFAULT_APP_SHORTCUTS,
    items: [row],
    listed: [{ id: 'task', title: '任务', items: [row] }],
    pinned: [],
    activeId: row.id,
    current: row,
    actionsOpen: false,
    confirming: false,
    query: '绩效',
    scope: 'all',
    hasRowActions: true,
    ...overrides,
  };
}

function actionsOf(): PaletteKeyActions & Record<string, ReturnType<typeof vi.fn>> {
  return {
    close: vi.fn(),
    escape: vi.fn(),
    pick: vi.fn(),
    run: vi.fn(),
    acceptConfirm: vi.fn(),
    openActions: vi.fn(),
    closeActions: vi.fn(),
    startNewTask: vi.fn(),
    setScope: vi.fn(),
    expand: vi.fn(),
  } as never;
}

/** 造一个够用的键盘事件：处理器只读这几样。 */
function keyEvent(key: string, options: { caret?: number; value?: string } = {}) {
  const field = document.createElement('input');
  field.value = options.value ?? '绩效';
  field.setSelectionRange(options.caret ?? field.value.length, options.caret ?? field.value.length);
  return {
    key,
    code: '',
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    currentTarget: field,
    nativeEvent: {
      isComposing: false,
      code: '',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    },
    preventDefault: vi.fn(),
  } as never;
}

describe('面板的键盘层', () => {
  it('确认盖着的时候，→ 不去开下面那张动作表', () => {
    const actions = actionsOf();
    paletteKeyHandler(stateOf({ confirming: true }), actions)(keyEvent('ArrowRight'));
    expect(actions.openActions).not.toHaveBeenCalled();
  });

  it('光标不在末尾时，→ 让给输入框自己', () => {
    const actions = actionsOf();
    paletteKeyHandler(stateOf(), actions)(keyEvent('ArrowRight', { caret: 0 }));
    expect(actions.openActions).not.toHaveBeenCalled();
  });

  it('光标在末尾且这一行有动作表时才拦下', () => {
    const actions = actionsOf();
    paletteKeyHandler(stateOf(), actions)(keyEvent('ArrowRight'));
    expect(actions.openActions).toHaveBeenCalledTimes(1);
  });

  it('确认盖着的时候，回车执行的是确认，不是选中行', () => {
    const actions = actionsOf();
    paletteKeyHandler(stateOf({ confirming: true }), actions)(keyEvent('Enter'));
    expect(actions.acceptConfirm).toHaveBeenCalledTimes(1);
    expect(actions.run).not.toHaveBeenCalled();
  });

  it('Tab 依次切换范围，到头绕回全部', () => {
    const actions = actionsOf();
    paletteKeyHandler(stateOf({ scope: 'workspace' }), actions)(keyEvent('Tab'));
    expect(actions.setScope).toHaveBeenCalledWith('all');
  });

  it('输入空了再按退格，退出命令范围', () => {
    const actions = actionsOf();
    paletteKeyHandler(
      stateOf({ query: '', scope: 'command' }),
      actions,
    )(keyEvent('Backspace', { value: '' }));
    expect(actions.setScope).toHaveBeenCalledWith('all');
  });
});
