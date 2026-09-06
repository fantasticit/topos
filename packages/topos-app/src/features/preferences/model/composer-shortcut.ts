export type ComposerSendShortcut = 'enter' | 'modifier-enter';

export const DEFAULT_COMPOSER_SEND_SHORTCUT: ComposerSendShortcut = 'modifier-enter';

export function submitsComposerOnEnter(
  shortcut: ComposerSendShortcut,
  event: {
    readonly ctrlKey: boolean;
    readonly isComposing: boolean;
    readonly keyCode: number;
    readonly metaKey: boolean;
    readonly shiftKey: boolean;
  },
): boolean {
  // `keyCode === 229` 覆盖仍不可靠地暴露 `isComposing` 的旧 WebView。
  if (event.isComposing || event.keyCode === 229 || event.shiftKey) {
    return false;
  }
  const modified = event.ctrlKey || event.metaKey;
  return shortcut === 'enter' ? !modified : modified;
}
