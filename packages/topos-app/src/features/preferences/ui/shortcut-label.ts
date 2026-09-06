import type { AppShortcutBinding } from '../model/app-shortcuts.js';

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
