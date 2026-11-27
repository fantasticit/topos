import type { AppShortcuts } from '../model/app-shortcuts.js';
import { DEFAULT_APP_SHORTCUTS, bindingOf } from '../model/app-shortcuts.js';
import type { PreferenceCall } from '../application/use-preference-resource.js';

export async function migrateDesktopBindings(
  call: PreferenceCall,
  bindings: AppShortcuts,
): Promise<AppShortcuts> {
  const response = (await call('desktop.shortcuts.migrate', { bindings })) as {
    bindings: Record<string, string>;
  };
  if (response === null || typeof response?.bindings !== 'object') {
    throw new Error('快捷键配置无法读取。');
  }
  return Object.fromEntries(
    Object.entries(DEFAULT_APP_SHORTCUTS).map(([key, fallback]) => [
      key,
      bindingOf(response.bindings[key], fallback),
    ]),
  ) as unknown as AppShortcuts;
}
/** 原生注册与宿主保存都成功，调用方才公布新状态；写盘失败要归还原热键。 */
export async function saveDesktopBindings(
  call: PreferenceCall,
  before: AppShortcuts,
  next: AppShortcuts,
  register: (binding: string) => Promise<void>,
): Promise<void> {
  const changed = before.toggleWindow !== next.toggleWindow;
  if (changed) {
    await register(next.toggleWindow);
  }
  try {
    await call('desktop.behavior.save', { patch: { shortcuts: { version: 1, bindings: next } } });
  } catch (error) {
    if (changed) {
      await register(before.toggleWindow);
    }
    throw error;
  }
}
