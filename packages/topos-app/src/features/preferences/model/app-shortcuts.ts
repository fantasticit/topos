export interface ShortcutKeyState {
  readonly altKey: boolean;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}
export type AppShortcutBinding = string;

export interface AppShortcuts {
  readonly toggleSidebar: AppShortcutBinding;
  readonly newTask: AppShortcutBinding;
  readonly openSettings: AppShortcutBinding;
  readonly findConversation: AppShortcutBinding;
  readonly openCommandPalette: AppShortcutBinding;
  readonly previousTask: AppShortcutBinding;
  readonly nextTask: AppShortcutBinding;
  readonly toggleSessionFiles: AppShortcutBinding;
  readonly toggleFullscreen: AppShortcutBinding;
  readonly toggleWindow: AppShortcutBinding;
  readonly focusComposer: AppShortcutBinding;
  readonly stopGeneration: AppShortcutBinding;
}

export const DEFAULT_APP_SHORTCUTS: AppShortcuts = {
  toggleSidebar: 'modifier|KeyB',
  newTask: 'modifier|KeyN',
  openSettings: 'modifier|Comma',
  findConversation: 'modifier|KeyF',
  /*
   * **⌘K 此前没有主人**：`LEGACY_BINDINGS` 里那条 `'modifier-k'` 只是一次旧写法迁移，
   * 没有任何命令绑在上面。同类产品都用它唤起这一层，所以缺省取它——但它在中文输入法与
   * 部分终端里可能被抢，因此与其余十一条一样**可改键、可设为不启用**。
   */
  openCommandPalette: 'modifier|KeyK',
  previousTask: 'modifier|BracketLeft',
  nextTask: 'modifier|BracketRight',
  toggleSessionFiles: 'modifier|shift|KeyB',
  toggleFullscreen: 'F11',
  toggleWindow: 'alt|shift|KeyW',
  focusComposer: 'modifier|KeyL',
  stopGeneration: 'Escape',
};
const LEGACY_BINDINGS: Readonly<Record<string, string>> = {
  'modifier-b': 'modifier|KeyB',
  'modifier-n': 'modifier|KeyN',
  'modifier-k': 'modifier|KeyK',
  'modifier-shift-b': 'modifier|shift|KeyB',
  'modifier-shift-n': 'modifier|shift|KeyN',
};

export function shortcutFromEvent(event: ShortcutKeyState): AppShortcutBinding | undefined {
  if (isModifierCode(event.code)) {
    return undefined;
  }
  const modified = event.ctrlKey || event.metaKey;
  const functionKey = /^F(?:[1-9]|1[0-2])$/.test(event.code);
  if (!modified && !event.altKey && !functionKey) {
    return undefined;
  }
  return [
    modified ? 'modifier' : '',
    event.altKey ? 'alt' : '',
    event.shiftKey ? 'shift' : '',
    event.code,
  ]
    .filter(Boolean)
    .join('|');
}

export function shortcutMatches(binding: AppShortcutBinding, event: ShortcutKeyState): boolean {
  if (binding === 'none') {
    return false;
  }
  const parts = binding.split('|');
  return (
    parts.at(-1) === event.code &&
    parts.includes('modifier') === (event.ctrlKey || event.metaKey) &&
    parts.includes('alt') === event.altKey &&
    parts.includes('shift') === event.shiftKey
  );
}

export function bindingOf(value: string | undefined, fallback: string): string {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'string') {
    return fallback;
  }
  const migrated = LEGACY_BINDINGS[value] ?? value;
  return migrated === 'none' || validBinding(migrated) ? migrated : fallback;
}

function validBinding(value: string): boolean {
  const parts = value.split('|');
  const code = parts.at(-1) ?? '';
  return code !== '' && !isModifierCode(code) && parts.slice(0, -1).every(isModifierName);
}

function isModifierName(value: string): boolean {
  return value === 'modifier' || value === 'alt' || value === 'shift';
}

function isModifierCode(code: string): boolean {
  return /^(?:Control|Meta|Alt|Shift)(?:Left|Right)$/.test(code);
}
