import { useEffect } from 'react';
import { fileDialogInvoke } from './native-invoke.js';

/** 独立窗口（菜单栏摘要、内容窗）请原生壳把主窗口带到前台并打开该任务。 */
export async function openTaskWindow(workspaceId: string, sessionId: string): Promise<void> {
  await fileDialogInvoke(window)?.('open_task_window', { workspaceId, sessionId });
}

/** 主窗口接收原生壳转来的「打开任务」事件；只接受工作区与任务标识都齐全的请求。 */
export function useDesktopOpenTask(open: (workspaceId: string, sessionId: string) => void) {
  useEffect(() => {
    const listener = (event: Event) => {
      const value = (event as CustomEvent<unknown>).detail as Record<string, unknown> | null;
      if (typeof value?.workspaceId === 'string' && typeof value.sessionId === 'string') {
        open(value.workspaceId, value.sessionId);
      }
    };
    window.addEventListener('desktop-open-task', listener);
    return () => window.removeEventListener('desktop-open-task', listener);
  }, [open]);
}
