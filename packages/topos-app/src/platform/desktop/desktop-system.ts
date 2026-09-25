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

export async function setDesktopPetIndependent(
  globals: DesktopSystemGlobals,
  enabled: boolean,
): Promise<void> {
  await invokeRequired(globals, 'set_desktop_pet_independent', { enabled });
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
