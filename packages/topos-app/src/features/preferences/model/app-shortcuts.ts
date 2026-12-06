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
  readonly nextAttention: AppShortcutBinding;
  /** 绑定写第 1 个（`…|Digit1`），同一组修饰键配 2–9 依次是第 2–9 个，见 {@link digitSlotOf}。 */
  readonly switchTask: AppShortcutBinding;
  readonly renameTask: AppShortcutBinding;
  readonly archiveTask: AppShortcutBinding;
  readonly openInWindow: AppShortcutBinding;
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
  nextAttention: 'modifier|KeyJ',
  switchTask: 'modifier|Digit1',
  renameTask: 'modifier|shift|KeyR',
  archiveTask: 'modifier|shift|Backspace',
  openInWindow: 'modifier|shift|KeyO',
};

/**
 * 「切换到侧栏第 n 个任务」：绑定只存第 1 个那一格（`modifier|Digit1`），按下同组修饰键加
 * 1–9 中的任一个即第 n 个。绑定不是数字 1 时按普通绑定处理（只认那一个键，即第 1 个）。
 * 答 1 起的序号；不匹配答 `undefined`。
 */
export function digitSlotOf(
  binding: AppShortcutBinding,
  event: ShortcutKeyState,
): number | undefined {
  const parts = binding.split('|');
  if (parts.at(-1) !== 'Digit1') {
    return shortcutMatches(binding, event) ? 1 : undefined;
  }
  const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
  if (digit === undefined) {
    return undefined;
  }
  // 逐项取而不是展开：真实的 KeyboardEvent 上这几项是原型上的访问器，展开拿不到。
  const asFirst: ShortcutKeyState = {
    code: 'Digit1',
    altKey: event.altKey,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    shiftKey: event.shiftKey,
  };
  return shortcutMatches(binding, asFirst) ? Number(digit) : undefined;
}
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
