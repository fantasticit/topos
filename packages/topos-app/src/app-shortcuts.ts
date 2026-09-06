export type AppShortcutBinding = string;

export interface AppShortcuts {
  readonly toggleSidebar: AppShortcutBinding;
  readonly newTask: AppShortcutBinding;
  readonly openSettings: AppShortcutBinding;
  readonly findConversation: AppShortcutBinding;
  readonly previousTask: AppShortcutBinding;
  readonly nextTask: AppShortcutBinding;
  readonly toggleArtifacts: AppShortcutBinding;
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
  previousTask: 'modifier|BracketLeft',
  nextTask: 'modifier|BracketRight',
  toggleArtifacts: 'modifier|shift|KeyB',
  toggleFullscreen: 'F11',
  toggleWindow: 'alt|shift|KeyW',
  focusComposer: 'modifier|KeyL',
  stopGeneration: 'Escape',
};

const STORAGE_KEY = 'topos.app-shortcuts.v1';
const LEGACY_BINDINGS: Readonly<Record<string, string>> = {
  'modifier-b': 'modifier|KeyB',
  'modifier-n': 'modifier|KeyN',
  'modifier-k': 'modifier|KeyK',
  'modifier-shift-b': 'modifier|shift|KeyB',
  'modifier-shift-n': 'modifier|shift|KeyN',
};

export function loadAppShortcuts(): AppShortcuts {
  if (typeof localStorage === 'undefined') {
    return DEFAULT_APP_SHORTCUTS;
  }
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '') as Partial<AppShortcuts>;
    const occupied = new Set(Object.values(stored).map((value) => bindingOf(value, 'none')));
    return Object.fromEntries(
      Object.entries(DEFAULT_APP_SHORTCUTS).map(([key, fallback]) => [
        key,
        bindingOf(stored[key as keyof AppShortcuts], occupied.has(fallback) ? 'none' : fallback),
      ]),
    ) as unknown as AppShortcuts;
  } catch {
    return DEFAULT_APP_SHORTCUTS;
  }
}

export function saveAppShortcuts(shortcuts: AppShortcuts): void {
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(shortcuts));
  } catch {
    // WebView 禁用本地存储时仍允许本次会话继续使用新配置。
  }
}

export function shortcutFromEvent(
  event: Pick<KeyboardEvent, 'altKey' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
): AppShortcutBinding | undefined {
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

export function shortcutMatches(
  binding: AppShortcutBinding,
  event: Pick<KeyboardEvent, 'altKey' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
): boolean {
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

export function shortcutLabel(binding: AppShortcutBinding): string {
  if (binding === 'none') {
    return '未设置';
  }
  const parts = binding.split('|');
  const labels = [
    ...(parts.includes('modifier') ? [isMac() ? '⌘' : 'Ctrl'] : []),
    ...(parts.includes('alt') ? [isMac() ? '⌥' : 'Alt'] : []),
    ...(parts.includes('shift') ? [isMac() ? '⇧' : 'Shift'] : []),
    keyLabel(parts.at(-1) ?? ''),
  ];
  return labels.join(isMac() ? ' ' : ' + ');
}

export function shortcutAriaKeys(binding: AppShortcutBinding): string | undefined {
  if (binding === 'none') {
    return undefined;
  }
  const parts = binding.split('|');
  const suffix = [
    ...(parts.includes('alt') ? ['Alt'] : []),
    ...(parts.includes('shift') ? ['Shift'] : []),
    keyLabel(parts.at(-1) ?? ''),
  ].join('+');
  return parts.includes('modifier') ? `Control+${suffix} Meta+${suffix}` : suffix;
}

export function platformModifierLabel(): string {
  return isMac() ? '⌘' : 'Ctrl';
}

function bindingOf(value: string | undefined, fallback: string): string {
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

function keyLabel(code: string): string {
  if (code.startsWith('Key')) {
    return code.slice(3);
  }
  if (code.startsWith('Digit')) {
    return code.slice(5);
  }
  const labels: Readonly<Record<string, string>> = {
    Space: '空格',
    Backquote: '`',
    Minus: '-',
    Equal: '+',
    Comma: ',',
    Escape: 'Esc',
    BracketLeft: '[',
    BracketRight: ']',
  };
  return labels[code] ?? code;
}

function isMac(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
}
