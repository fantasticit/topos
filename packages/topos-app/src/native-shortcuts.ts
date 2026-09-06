type NativeInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
type Globals = {
  __TAURI__?: { core?: { invoke?: NativeInvoke } };
  __TAURI_INTERNALS__?: { invoke?: NativeInvoke };
};

/**
 * 原生侧回的是稳定标识（`shortcuts.rs` 里那几个常量），面向用户的句子在这里成形：
 * 发生了什么、为什么、去界面上的哪里做下一步。标识之外的一切（IPC 自己抛的英文串、
 * 未来新增而这里还没认的原因）都走兜底那一条，不允许把技术串端到界面上。
 */
const REASONS: Readonly<Record<string, string>> = {
  'window-shortcut/unparsable':
    '这个按键组合无法识别，系统不认得其中的按键名称。请在「设置 → 快捷键」的「按键绑定」一列重新录入。',
  'window-shortcut/unsupported-modifier':
    '这个组合含有不支持的修饰键，窗口快捷键只接受 Ctrl / ⌘、Alt 与 Shift。请在「设置 → 快捷键」的「按键绑定」一列重新录入。',
  'window-shortcut/register-failed':
    '这个组合键未能注册到系统，可能已被其他应用占用。请在「设置 → 快捷键」的「按键绑定」一列换一个组合键。',
  'window-shortcut/release-failed':
    '原有的窗口快捷键未能释放，新的组合键尚未生效。系统仍持有上一次的注册，请重新启动应用后再试。',
  'window-shortcut/state-unreadable':
    '窗口快捷键的当前状态读取失败，本次修改没有保存。这通常是上一次操作中断留下的，请重新启动应用后再试。',
};

/*
 * 第三段写全「设置 → 快捷键」而不是只说「按键绑定」一列：这几句有两个出口，除了设置
 * 面板里那一行，还有应用挂载时的重注册（`use-app-shortcuts.ts`）——那一下弹出来时设置
 * 面板关着，只说「一列」用户无从找起。
 */
export const WINDOW_SHORTCUT_FALLBACK =
  '窗口快捷键未能保存，原生窗口服务没有响应。请重新启动应用后再试；若仍未恢复，请在「设置 → 诊断」导出诊断信息。';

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
    throw new Error(REASONS[codeOf(cause)] ?? WINDOW_SHORTCUT_FALLBACK);
  }
}

function codeOf(cause: unknown): string {
  if (typeof cause === 'string') {
    return cause;
  }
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
