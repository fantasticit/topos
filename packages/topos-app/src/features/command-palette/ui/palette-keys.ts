import type { KeyboardEvent } from 'react';

import { shortcutMatches, type AppShortcuts } from '@/features/preferences/model/index.js';

import { jumpGroup, moveSelection } from '../model/palette-nav.js';
import type { PaletteGroup, PaletteItem, PaletteScope } from '../model/palette-types.js';

/** 面板此刻的样子。**只读**——处理器不改它，只发出下一步该做什么。 */
export interface PaletteKeyState {
  readonly shortcuts: AppShortcuts;
  readonly items: readonly PaletteItem[];
  readonly listed: readonly PaletteGroup[];
  readonly pinned: readonly PaletteItem[];
  readonly activeId: string | undefined;
  readonly current: PaletteItem | undefined;
  readonly actionsOpen: boolean;
  readonly confirming: boolean;
  readonly query: string;
  readonly scope: PaletteScope;
  readonly hasRowActions: boolean;
}

export interface PaletteKeyActions {
  readonly close: () => void;
  readonly escape: () => void;
  readonly pick: (id: string | undefined) => void;
  readonly run: (item: PaletteItem) => void;
  readonly acceptConfirm: () => void;
  readonly openActions: () => void;
  readonly closeActions: () => void;
  readonly startNewTask: () => void;
  readonly setScope: (scope: PaletteScope) => void;
  readonly expand: () => void;
}

const SCOPE_ORDER: readonly PaletteScope[] = ['all', 'task', 'command', 'file', 'workspace'];

/** 光标是不是停在输入的末尾（且没有选区）。 */
function caretAtEnd(event: KeyboardEvent<HTMLInputElement>): boolean {
  const field = event.currentTarget;
  return field.selectionStart === field.selectionEnd && field.selectionStart === field.value.length;
}

/**
 * 面板的键盘层。**从组件里搬出来**，理由是 `complexity` 那道闸——十来个键各有各的分支，
 * 与渲染写在同一个函数里，那个函数就再也读不动了。
 *
 * 这里不碰状态：每一条分支只调 `actions` 上的一件事，因此可以脱离 React 单测。
 */
export function paletteKeyHandler(
  state: PaletteKeyState,
  actions: PaletteKeyActions,
): (event: KeyboardEvent<HTMLInputElement>) => void {
  return (event) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (shortcutMatches(state.shortcuts.openCommandPalette, event.nativeEvent)) {
      event.preventDefault();
      actions.close();
      return;
    }
    const modified = event.metaKey || event.ctrlKey;
    if (event.key === 'Escape') {
      event.preventDefault();
      actions.escape();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      onEnter(state, actions, modified);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      actions.pick(
        modified
          ? jumpGroup(state.listed, state.pinned, state.activeId, delta)
          : moveSelection(state.items, state.activeId, delta),
      );
      return;
    }
    /*
     * **确认那一层盖着的时候，方向键不再去动下面那张表。**
     *
     * 不短路的话，眼前是确认、`→` 却把行内动作表摊开，两块同时在；而回车仍然先看
     * `confirming`——用户看着动作表按回车，执行的是归档。D9 要求"当前处于第几层"
     * 唯一，这里就是那个唯一。
     */
    if (event.key === 'ArrowRight' && state.hasRowActions && !state.confirming) {
      /*
       * **光标不在末尾时，`→` 是文本编辑键，不归面板管。**
       *
       * 任务组永远排第一（D2），于是"选中行有动作表"几乎恒为真；不看光标就等于
       * 用户一搜出任务，输入框里再也不能右移一格——打错一个字只能靠鼠标。
       */
      if (caretAtEnd(event)) {
        event.preventDefault();
        actions.openActions();
        return;
      }
    }
    if (event.key === 'ArrowLeft' && state.actionsOpen && !state.confirming) {
      event.preventDefault();
      actions.closeActions();
      return;
    }
    onSecondary(state, actions, event, modified);
  };
}

function onEnter(state: PaletteKeyState, actions: PaletteKeyActions, modified: boolean): void {
  if (state.confirming) {
    actions.acceptConfirm();
    return;
  }
  if (modified) {
    actions.startNewTask();
    return;
  }
  if (state.current !== undefined) {
    actions.run(state.current);
  }
}

/** 范围切换、退出命令范围、扩大搜索——三条都不改选中行。 */
function onSecondary(
  state: PaletteKeyState,
  actions: PaletteKeyActions,
  event: KeyboardEvent<HTMLInputElement>,
  modified: boolean,
): void {
  if (event.key === 'Tab') {
    event.preventDefault();
    const at = SCOPE_ORDER.indexOf(state.scope);
    const step = event.shiftKey ? SCOPE_ORDER.length - 1 : 1;
    actions.setScope(SCOPE_ORDER[(at + step) % SCOPE_ORDER.length] ?? 'all');
    return;
  }
  if (event.key === 'Backspace' && state.query === '' && state.scope !== 'all') {
    event.preventDefault();
    actions.setScope('all');
    return;
  }
  if (modified && event.shiftKey && event.code === 'KeyA') {
    // 扩大到全部工作区：面板里唯一一条需要等的操作，键位与吸底那一行同义。
    event.preventDefault();
    actions.expand();
  }
}
