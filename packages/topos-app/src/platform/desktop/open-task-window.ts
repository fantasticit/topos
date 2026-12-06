import { useEffect, useRef } from 'react';
import { fileDialogInvoke } from './native-invoke.js';

/** 独立窗口（菜单栏摘要、内容窗）请原生壳把主窗口带到前台并打开该任务。 */
export async function openTaskWindow(workspaceId: string, sessionId: string): Promise<void> {
  await fileDialogInvoke(window)?.('open_task_window', { workspaceId, sessionId });
}

/** 主窗口能执行的两种原生导航：打开一条任务、打开设置的某一页。 */
export interface DesktopNavigationPort {
  readonly openTask: (workspaceId: string, sessionId: string) => void;
  readonly openSettings: (pane?: string, section?: string) => void;
  /** 此刻能不能执行导航（后台服务已连上）。就绪时向原生壳取走就绪前记下的那一次请求。 */
  readonly ready: boolean;
}

type Detail = Record<string, unknown> | null | undefined;

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function openTaskFrom(value: Detail, port: DesktopNavigationPort): boolean {
  if (typeof value?.workspaceId === 'string' && typeof value.sessionId === 'string') {
    port.openTask(value.workspaceId, value.sessionId);
    return true;
  }
  return false;
}

function openSettingsFrom(value: Detail, port: DesktopNavigationPort): void {
  port.openSettings(optionalText(value?.pane), optionalText(value?.section));
}

/** 原生壳在页面就绪前记下的那一次请求（`desktop_navigation_ready` 的返回值）。 */
export function applyPendingNavigation(pending: unknown, port: DesktopNavigationPort): void {
  const value = pending as Detail;
  if (value?.kind === 'task') {
    openTaskFrom(value, port);
  } else if (value?.kind === 'settings') {
    openSettingsFrom(value, port);
  }
}

/**
 * 主窗口接收原生壳转来的导航（菜单栏摘要、系统通知、深链接）。打开任务只接受工作区与
 * 任务标识都齐全的请求；设置页不认识时由设置壳按现有导航回落。
 *
 * 冷启动时请求先于页面到达，原生壳把它记下；页面就绪（`ready`）后在这里取走执行。
 */
export function useDesktopNavigation(port: DesktopNavigationPort) {
  const latest = useRef(port);
  latest.current = port;
  useEffect(() => {
    const onTask = (event: Event) => {
      openTaskFrom((event as CustomEvent<unknown>).detail as Detail, latest.current);
    };
    const onSettings = (event: Event) => {
      openSettingsFrom((event as CustomEvent<unknown>).detail as Detail, latest.current);
    };
    window.addEventListener('desktop-open-task', onTask);
    window.addEventListener('desktop-open-settings', onSettings);
    return () => {
      window.removeEventListener('desktop-open-task', onTask);
      window.removeEventListener('desktop-open-settings', onSettings);
    };
  }, []);
  useEffect(() => {
    if (!port.ready) {
      return;
    }
    // 取走即清空，重复调用只会得到空；结果总交给最新的处理函数，不因重渲染丢掉。
    void fileDialogInvoke(window)?.('desktop_navigation_ready')
      .then((pending) => applyPendingNavigation(pending, latest.current))
      .catch(() => undefined);
  }, [port.ready]);
}
