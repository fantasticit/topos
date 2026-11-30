import type { Terminal } from '@xterm/xterm';

/** 快捷键不依赖浏览器把按键翻译成原生编辑命令。 */
export function bindTerminalClipboard(
  term: Terminal,
  element: HTMLElement,
  canPaste: () => boolean,
  reportError: (message: string) => void,
  showMenu: () => void,
) {
  let disposed = false;
  const perform = async (action: () => Promise<void>) => {
    try {
      await action();
      if (!disposed) {
        reportError('');
      }
    } catch {
      if (!disposed) {
        reportError('无法访问剪贴板，请检查系统权限后重试。');
      }
    }
  };
  const copy = () => {
    const selection = term.getSelection();
    if (selection) {
      void perform(() => navigator.clipboard.writeText(selection));
    }
  };
  const paste = () => {
    if (canPaste()) {
      void perform(async () => {
        const text = await navigator.clipboard.readText();
        if (!disposed && canPaste()) {
          term.paste(text);
          term.focus();
        }
      });
    }
  };
  term.attachCustomKeyEventHandler((event) => {
    if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
      event.preventDefault();
      if (event.type === 'keydown') {
        showMenu();
      }
      return false;
    }
    const shortcut = !event.altKey && (event.metaKey || (event.ctrlKey && event.shiftKey));
    const key = event.key.toLowerCase();
    if (!shortcut || !['c', 'v'].includes(key) || (key === 'c' && !term.getSelection())) {
      return true;
    }
    event.preventDefault();
    if (event.type === 'keydown') {
      if (key === 'c') {
        copy();
      } else {
        paste();
      }
    }
    return false;
  });
  // 系统“编辑→复制”通过原生 copy 事件写入事件剪贴板。
  const nativeCopy = (event: ClipboardEvent) => {
    const selection = term.getSelection();
    if (selection) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.clipboardData) {
        event.clipboardData.setData('text/plain', selection);
      } else {
        copy();
      }
    }
  };
  element.addEventListener('copy', nativeCopy, true);
  return {
    copy,
    paste,
    dispose() {
      disposed = true;
      element.removeEventListener('copy', nativeCopy, true);
    },
  };
}
