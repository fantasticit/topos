import { readDesktopConfig, writeDesktopConfig } from './desktop-config.js';
import { desktopBehaviorOf } from './desktop-behavior.js';
import { HostError } from './errors.js';

/** 宿主没有值时才迁入旧客户端数据；尚未接入的命令不自动注册原生热键。 */
export function migrateDesktopShortcuts(home: string, bindings: unknown) {
  const current = readDesktopConfig(home).shortcuts;
  if (current !== undefined) {
    return current;
  }
  const parsed = desktopBehaviorOf({ shortcuts: { version: 1, bindings } }).shortcuts;
  if (parsed === undefined || !validShortcutSet(parsed.bindings)) {
    throw new HostError(
      'SHORTCUTS_INVALID',
      '快捷键配置无效或存在冲突。请检查「设置 → 快捷键」后重试。',
    );
  }
  writeDesktopConfig(home, { shortcuts: parsed });
  return parsed;
}
export function validShortcutSet(bindings: Readonly<Record<string, string>>): boolean {
  const seen = new Set<string>();
  for (const binding of Object.values(bindings)) {
    if (binding === 'none') {
      continue;
    }
    if (
      !/^(?:modifier\|)?(?:alt\|)?(?:shift\|)?(?:Key[A-Z]|Digit\d|F(?:[1-9]|1[0-2])|[A-Z][A-Za-z]+)$/.test(
        binding,
      ) ||
      seen.has(binding)
    ) {
      return false;
    }
    seen.add(binding);
  }
  return true;
}
