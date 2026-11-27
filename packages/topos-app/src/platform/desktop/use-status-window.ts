import { useEffect, useState } from 'react';
import { fileDialogInvoke } from './file-dialogs.js';
import {
  configureStatusWindow,
  isStatusWindow,
  statusWindowDisplays,
  type StatusWindowPreferences,
  type StatusDisplay,
} from './status-window.js';

/** 仅主窗口管理原生窗；原生窗关闭后，设置重试或变更才重新打开。 */
export function useStatusWindow(
  preferences: StatusWindowPreferences,
  refresh: number,
  open: (workspaceId: string, sessionId: string) => void,
  onError: (message: string) => void,
) {
  const [displays, setDisplays] = useState<StatusDisplay[]>([]);
  const native = fileDialogInvoke(window) !== undefined;
  useEffect(() => {
    if (!native || isStatusWindow()) {
      return;
    }
    let active = true;
    void configureStatusWindow(window, preferences).catch((reason: unknown) => {
      if (active) {
        onError(reason instanceof Error ? reason.message : '无法打开状态浮窗，请重试。');
      }
    });
    return () => {
      active = false;
    };
  }, [native, preferences, refresh, onError]);
  useEffect(() => {
    if (!native || isStatusWindow()) {
      return;
    }
    let active = true;
    void statusWindowDisplays(window)
      .then((value) => {
        if (active) {
          setDisplays(value);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [native, refresh]);
  useEffect(() => {
    if (isStatusWindow()) {
      return;
    }
    const listener = (event: Event) => {
      const value = (event as CustomEvent<unknown>).detail as Record<string, unknown> | null;
      if (typeof value?.workspaceId === 'string' && typeof value.sessionId === 'string') {
        open(value.workspaceId, value.sessionId);
      }
    };
    window.addEventListener('desktop-open-task', listener);
    return () => window.removeEventListener('desktop-open-task', listener);
  }, [open]);
  return { native, displays };
}
