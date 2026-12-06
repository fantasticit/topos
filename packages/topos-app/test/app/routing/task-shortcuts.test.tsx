import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, renderHook } from '@testing-library/react';

import { initialState } from '@/app/composition/app-state.js';
import { useAppShortcuts, type TaskShortcutCommands } from '@/app/routing/use-app-shortcuts.js';
import { DEFAULT_APP_SHORTCUTS, digitSlotOf } from '@/features/preferences/model/app-shortcuts.js';
import { conflictingCommand } from '@/features/preferences/model/shortcut-commands.js';

afterEach(cleanup);

const key = (code: string, extra: Partial<KeyboardEventInit> = {}) =>
  ({ code, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, ...extra }) as const;

it('U22 一条「第 1 个」的绑定管 1–9；修饰键不同或数字 0 都不算', () => {
  const binding = DEFAULT_APP_SHORTCUTS.switchTask;
  expect(digitSlotOf(binding, key('Digit1'))).toBe(1);
  expect(digitSlotOf(binding, key('Digit9'))).toBe(9);
  expect(digitSlotOf(binding, key('Digit0'))).toBeUndefined();
  expect(digitSlotOf(binding, key('Digit3', { shiftKey: true }))).toBeUndefined();
  // 改成别的键之后只认那一个键。
  expect(digitSlotOf('modifier|KeyY', key('KeyY'))).toBe(1);
  expect(digitSlotOf('modifier|KeyY', key('Digit2'))).toBeUndefined();
  expect(digitSlotOf('none', key('Digit1'))).toBeUndefined();
});

it('U22 新增的缺省键位彼此、与既有命令都不冲突', () => {
  for (const id of [
    'nextAttention',
    'switchTask',
    'renameTask',
    'archiveTask',
    'openInWindow',
  ] as const) {
    expect(
      conflictingCommand(DEFAULT_APP_SHORTCUTS, id, DEFAULT_APP_SHORTCUTS[id]),
    ).toBeUndefined();
  }
});

it('U22 按下绑定键各自派给对应的任务命令', () => {
  const commands = {
    nextAttention: vi.fn(),
    renameTask: vi.fn(),
    archiveTask: vi.fn(),
    switchTask: vi.fn(),
    openInWindow: vi.fn(),
  } satisfies TaskShortcutCommands;
  renderHook(() =>
    useAppShortcuts({
      state: initialState(),
      dispatch: vi.fn(),
      toggleSidebar: vi.fn(),
      onNew: vi.fn(),
      onFind: vi.fn(),
      onArtifacts: vi.fn(),
      onStop: vi.fn(),
      busy: false,
      taskCommands: commands,
    }),
  );
  fireEvent.keyDown(window, key('KeyJ'));
  fireEvent.keyDown(window, key('KeyR', { shiftKey: true }));
  fireEvent.keyDown(window, key('Backspace', { shiftKey: true }));
  fireEvent.keyDown(window, key('Digit4'));
  fireEvent.keyDown(window, key('KeyO', { shiftKey: true }));
  expect(commands.openInWindow).toHaveBeenCalledTimes(1);
  expect(commands.nextAttention).toHaveBeenCalledTimes(1);
  expect(commands.renameTask).toHaveBeenCalledTimes(1);
  expect(commands.archiveTask).toHaveBeenCalledTimes(1);
  expect(commands.switchTask).toHaveBeenCalledWith(4);
});
