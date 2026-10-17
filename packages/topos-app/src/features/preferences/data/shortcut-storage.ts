import { DEFAULT_APP_SHORTCUTS, bindingOf, type AppShortcuts } from '../model/app-shortcuts.js';

const STORAGE_KEY = 'topos.app-shortcuts.v1';

export function loadAppShortcuts(): AppShortcuts {
  if (typeof localStorage === 'undefined') {
    return DEFAULT_APP_SHORTCUTS;
  }
  try {
    const stored = migrateStored(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? ''));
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

/** 旧持久化 id → 新 id。只在新 id 没有存值时迁移；旧 id 不再写回，因此只迁一次。 */
const RENAMED_IDS: Readonly<Record<string, keyof AppShortcuts>> = {
  toggleArtifacts: 'toggleSessionFiles',
};

function migrateStored(raw: Record<string, string>): Partial<AppShortcuts> {
  const next: Record<string, string> = { ...raw };
  for (const [oldId, newId] of Object.entries(RENAMED_IDS)) {
    if (oldId in next) {
      if (!(newId in next)) {
        next[newId] = next[oldId] as string;
      }
      delete next[oldId];
    }
  }
  return next as Partial<AppShortcuts>;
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
