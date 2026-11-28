import { fileDialogInvoke } from './native-invoke.js';

export interface FocusGuardState {
  supported: boolean;
  requested: boolean;
  effective: boolean;
  requiresRestart: boolean;
}
export interface DockState {
  supported: boolean;
  effectiveAssetId: string;
  choices: string[];
  additionalAssetsAvailable: boolean;
}
export async function readFocusGuard(): Promise<FocusGuardState> {
  const invoke = fileDialogInvoke(window);
  return invoke
    ? ((await invoke('desktop_focus_guard_state')) as FocusGuardState)
    : { supported: false, requested: false, effective: false, requiresRestart: false };
}
export async function readDockState(): Promise<DockState> {
  const invoke = fileDialogInvoke(window);
  return invoke
    ? ((await invoke('desktop_dock_state')) as DockState)
    : { supported: false, effectiveAssetId: '', choices: [], additionalAssetsAvailable: false };
}
export async function selectDockIcon(assetId: string) {
  const invoke = fileDialogInvoke(window);
  if (!invoke) {
    throw new Error('此操作仅在桌面端可用。');
  }
  await invoke('desktop_dock_select', { assetId });
}
export async function requestSafeRestart() {
  const invoke = fileDialogInvoke(window);
  if (!invoke) {
    throw new Error('此操作仅在桌面端可用。');
  }
  await invoke('desktop_safe_restart');
}

/** 更新桥接只开放固定命令；应用层不直接接触原生 invoke。 */
export function desktopUpdateAdapter() {
  const invoke = fileDialogInvoke(window);
  return invoke
    ? (action: string, enabled?: boolean) =>
        invoke('desktop_update', { action, ...(enabled === undefined ? {} : { enabled }) })
    : undefined;
}
