type NativeInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
type Globals = {
  __TAURI__?: { core?: { invoke?: NativeInvoke } };
  __TAURI_INTERNALS__?: { invoke?: NativeInvoke };
};

export function nativeShortcutInvoke(): NativeInvoke | undefined {
  const globals = window as unknown as Globals;
  return globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
}

export async function registerWindowShortcut(binding: string): Promise<void> {
  const invoke = nativeShortcutInvoke();
  if (invoke === undefined) {
    return;
  }
  try {
    await invoke('set_window_shortcut', { binding });
  } catch (cause) {
    throw new Error(reasonOf(cause));
  }
}

/**
 * 原生侧回的是可读中文（「不支持的修饰键」「无法读取窗口快捷键状态」等），照原样端给
 * 用户；只有真拿不到原因时才回落到「被占用」。三种原因都说成占用，会让一个组合键根本
 * 解析不了的用户去查是哪个别的应用抢走了它。
 */
function reasonOf(cause: unknown): string {
  const text = typeof cause === 'string' ? cause : messageOf(cause);
  return text.trim() === ''
    ? '窗口快捷键未注册，可能已被其他应用占用。请选择其他组合键后重试。'
    : text;
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : '';
}

export async function toggleFullscreen(): Promise<void> {
  const invoke = nativeShortcutInvoke();
  if (invoke !== undefined) {
    await invoke('toggle_fullscreen');
    return;
  }
  if (document.fullscreenElement !== null) {
    await document.exitFullscreen();
  } else {
    await document.documentElement.requestFullscreen();
  }
}
