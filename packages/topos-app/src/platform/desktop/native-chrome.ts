/** 桌面内容默认保留系统复制菜单，只有无选区的窗口操作区拦截。 */
import { isTauriRuntime, type TauriGlobals } from './window-chrome.js';

export function applyNativeChrome(win: Window): () => void {
  if (!isTauriRuntime(win as unknown as TauriGlobals)) {
    return () => undefined;
  }
  const doc = win.document;
  doc.documentElement.dataset.nativeChrome = 'on';
  const onContextMenu = (event: Event): void => {
    if (allowsContextMenu(event.target, win)) {
      return;
    }
    event.preventDefault();
  };
  doc.addEventListener('contextmenu', onContextMenu);
  return () => {
    doc.removeEventListener('contextmenu', onContextMenu);
    delete doc.documentElement.dataset.nativeChrome;
  };
}

function allowsContextMenu(target: EventTarget | null, win: Window): boolean {
  if (!(target instanceof Element)) {
    return true;
  }
  // 选区可能位于可操作的内容行中；右键不能因祖先是按钮而丢失复制入口。
  if (win.getSelection()?.isCollapsed === false) {
    return true;
  }
  if (target.closest('input, textarea, [contenteditable="true"], [data-selectable]')) {
    return true;
  }
  return (
    target.closest(
      'button, [role="button"], [role="separator"], [data-tauri-drag-region], [data-unselectable]',
    ) === null
  );
}
