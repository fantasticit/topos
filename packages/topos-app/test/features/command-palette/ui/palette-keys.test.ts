import type { KeyboardEvent } from 'react';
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

/** 造一个够用的键盘事件：处理器只读这几样。`preventDefault` 是 spy，用例要断言它。 */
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
  } as unknown as KeyboardEvent<HTMLInputElement> & { preventDefault: ReturnType<typeof vi.fn> };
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

  it.each(['ArrowDown', 'ArrowUp', 'Tab', 'Backspace'])(
    '确认盖着的时候，%s 不去动下面那一层',
    (key) => {
      const actions = actionsOf();
      paletteKeyHandler(
        stateOf({ confirming: true, query: '', scope: 'command' }),
        actions,
      )(keyEvent(key, { value: '' }));
      expect(actions.pick).not.toHaveBeenCalled();
      expect(actions.setScope).not.toHaveBeenCalled();
      expect(actions.expand).not.toHaveBeenCalled();
    },
  );

  it('确认盖着的时候，按键一律被吃掉——Tab 不许把焦点带出面板', () => {
    const actions = actionsOf();
    const event = keyEvent('Tab');
    paletteKeyHandler(stateOf({ confirming: true }), actions)(event);
    expect(event.preventDefault).toHaveBeenCalled();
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
