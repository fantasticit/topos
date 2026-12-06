import { fileDialogInvoke, type FileDialogGlobals } from './native-invoke.js';

/**
 * 任务窗口（U20）的原生那一半：开窗（同一条任务只开一扇，再开即聚焦）、改窗口标题，
 * 以及主窗口得知「哪几条任务此刻开着窗口」。
 *
 * 只有桌面壳做得到；浏览器里 {@link taskWindowsAvailable} 答否，入口就不出现。
 */
export function taskWindowsAvailable(globals: FileDialogGlobals = window): boolean {
  return fileDialogInvoke(globals) !== undefined;
}

export async function openTaskInNewWindow(
  task: { readonly workspaceId: string; readonly sessionId: string },
  title: string,
  globals: FileDialogGlobals = window,
): Promise<void> {
  await fileDialogInvoke(globals)?.('desktop_task_window_open', {
    workspaceId: task.workspaceId,
    sessionId: task.sessionId,
    title,
  });
}

export async function retitleTaskWindow(
  title: string,
  globals: FileDialogGlobals = window,
): Promise<void> {
  await fileDialogInvoke(globals)?.('desktop_task_window_title', { title });
}

/** 原生壳每次账本变化都推一份完整名单（`task-window.rs` 的 `announce`）。 */
export function subscribeTaskWindows(listener: (sessionIds: readonly string[]) => void) {
  const onChange = (event: Event) => {
    const ids = ((event as CustomEvent<unknown>).detail as { sessionIds?: unknown } | null)
      ?.sessionIds;
    if (Array.isArray(ids)) {
      listener(ids.filter((one): one is string => typeof one === 'string'));
    }
  };
  window.addEventListener('desktop-task-windows', onChange);
  return () => window.removeEventListener('desktop-task-windows', onChange);
}
