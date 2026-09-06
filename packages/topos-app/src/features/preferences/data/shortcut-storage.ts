import { DEFAULT_APP_SHORTCUTS, bindingOf, type AppShortcuts } from '../model/app-shortcuts.js';

const STORAGE_KEY = 'topos.app-shortcuts.v1';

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
