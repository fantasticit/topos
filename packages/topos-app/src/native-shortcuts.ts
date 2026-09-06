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
  } catch {
    throw new Error('窗口快捷键未注册，可能已被其他应用占用。请选择其他组合键后重试。');
  }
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
