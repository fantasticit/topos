import { fileDialogInvoke, type FileDialogGlobals } from './native-invoke.js';
import { useEffect, useState } from 'react';
import {
  configureStatusWindow,
  isStatusWindow,
  statusWindowDisplays,
  type StatusWindowPreferences,
  type StatusDisplay,
} from './status-window.js';
export type DesktopNotificationPermission = 'granted' | 'denied' | 'default' | 'unavailable';

export interface DesktopSystemState {
  readonly available: boolean;
  readonly autostart: boolean;
  readonly notificationPermission: DesktopNotificationPermission;
}

type InvokeFn = (command: string, args?: unknown) => Promise<unknown>;

interface NotificationApi {
  readonly permission?: string;
  requestPermission?: () => Promise<string>;
}

export interface DesktopSystemGlobals {
  readonly __TAURI__?: { readonly core?: { readonly invoke?: InvokeFn } | undefined } | undefined;
  readonly __TAURI_INTERNALS__?: { readonly invoke?: InvokeFn } | undefined;
  readonly Notification?: NotificationApi | undefined;
}

const UNAVAILABLE: DesktopSystemState = {
  available: false,
  autostart: false,
  notificationPermission: 'unavailable',
};

function invokeOf(globals: DesktopSystemGlobals): InvokeFn | undefined {
  return globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
}

export function canControlDesktopSystem(globals: DesktopSystemGlobals): boolean {
  return invokeOf(globals) !== undefined;
}

function permissionOf(value: unknown): DesktopNotificationPermission {
  return value === 'granted' || value === 'denied' || value === 'default' ? value : 'unavailable';
}

export async function desktopSystemState(
  globals: DesktopSystemGlobals,
): Promise<DesktopSystemState> {
  const invoke = invokeOf(globals);
  if (invoke !== undefined) {
    const value = await invoke('desktop_system_state');
    if (typeof value !== 'object' || value === null) {
      return UNAVAILABLE;
    }
    const state = value as { autostart?: unknown; notificationPermission?: unknown };
    return {
      available: true,
      autostart: state.autostart === true,
      notificationPermission: permissionOf(state.notificationPermission),
    };
  }
  if (globals.Notification === undefined) {
    return UNAVAILABLE;
  }
  return {
    available: false,
    autostart: false,
    notificationPermission: permissionOf(globals.Notification.permission),
  };
}

async function invokeRequired(
  globals: DesktopSystemGlobals,
  command: string,
  args?: unknown,
): Promise<unknown> {
  const invoke = invokeOf(globals);
  if (invoke === undefined) {
    throw new Error('当前环境不支持此系统设置。');
  }
  return invoke(command, args);
}

export async function setKeepAwake(globals: DesktopSystemGlobals, enabled: boolean): Promise<void> {
  await invokeRequired(globals, 'set_keep_awake', { enabled });
}

export async function setBackgroundEnabled(
  globals: DesktopSystemGlobals,
  enabled: boolean,
): Promise<void> {
  await invokeRequired(globals, 'set_background_enabled', { enabled });
}

export async function setAutostart(globals: DesktopSystemGlobals, enabled: boolean): Promise<void> {
  await invokeRequired(globals, 'set_autostart', { enabled });
}

export async function requestDesktopNotificationPermission(
  globals: DesktopSystemGlobals,
): Promise<DesktopNotificationPermission> {
  const invoke = invokeOf(globals);
  if (invoke !== undefined) {
    return permissionOf(await invoke('request_notification_permission'));
  }
  return permissionOf(await globals.Notification?.requestPermission?.());
}

export { fileDialogInvoke, type FileDialogGlobals } from './native-invoke.js';
export async function chooseJsonFile(globals: FileDialogGlobals): Promise<File | undefined> {
  const invoke = fileDialogInvoke(globals);
  if (!invoke) {
    throw new Error('当前环境不支持系统文件选择。');
  }
  const value = await invoke('read_json_file');
  if (value === null) {
    return undefined;
  }
  const result = value as { name?: unknown; text?: unknown };
  if (typeof result?.name !== 'string' || typeof result.text !== 'string') {
    throw new Error('文件读取未完成。请重新选择。');
  }
  return new File([result.text], result.name, { type: 'application/json' });
}
/** 桌面端等待真实落盘；浏览器保留下载路径。不向宿主传任意写入路径。 */
export async function saveTextFile(
  globals: FileDialogGlobals,
  name: string,
  text: string,
): Promise<'saved' | 'cancelled' | 'downloaded'> {
  const invoke = fileDialogInvoke(globals);
  if (invoke) {
    const saved = await invoke('save_text_file', { name, text });
    if (saved !== true && saved !== false) {
      throw new Error('无法确认文件保存结果，请重试。');
    }
    return saved ? 'saved' : 'cancelled';
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  return 'downloaded';
}
export async function openDirectory(
  globals: FileDialogGlobals,
  path: string,
  parent = false,
): Promise<void> {
  const invoke = fileDialogInvoke(globals);
  if (!invoke) {
    throw new Error('当前环境不支持打开本机目录。请复制路径后在文件管理器中打开。');
  }
  await invoke('open_directory', { path, parent });
}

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

export { type StatusDisplay } from './status-window.js';

export { contentWindow } from './content-window.js';
export { runWindowControl } from './window-controls.js';
export { readFocusGuard, requestSafeRestart, type FocusGuardState } from './native-settings.js';

export { desktopUpdateAdapter } from './native-settings.js';

/** 原生壳只打开预先声明的系统通知设置页。 */
export async function openNotificationSettings(globals: DesktopSystemGlobals): Promise<void> {
  await invokeRequired(globals, 'open_notification_settings');
}
