import { fileDialogInvoke, type FileDialogGlobals } from './native-invoke.js';

export interface StatusWindowPreferences {
  enabled: boolean;
  position: 'top' | 'bottom-right';
  display: 'main' | { id: string };
}
export interface StatusDisplay {
  id: string;
  name: string;
}
export function isStatusWindow(): boolean {
  return new URLSearchParams(window.location.search).get('desktopSurface') === 'task-status';
}
let configurationTail: Promise<unknown> = Promise.resolve();
export async function configureStatusWindow(
  globals: FileDialogGlobals,
  preferences: StatusWindowPreferences,
): Promise<void> {
  const invoke = fileDialogInvoke(globals);
  const args = {
    enabled: preferences.enabled,
    position: preferences.position,
    display: preferences.display === 'main' ? null : preferences.display.id,
  };
  const current = configurationTail
    .catch(() => undefined)
    .then(() => invoke?.('configure_status_window', args));
  configurationTail = current;
  await current;
}
export async function statusWindowDisplays(globals: FileDialogGlobals): Promise<StatusDisplay[]> {
  const value = await fileDialogInvoke(globals)?.('status_window_displays');
  return Array.isArray(value)
    ? value.filter(
        (one): one is StatusDisplay => typeof one?.id === 'string' && typeof one?.name === 'string',
      )
    : [];
}
export async function openTaskWindow(workspaceId: string, sessionId: string): Promise<void> {
  await fileDialogInvoke(window)?.('open_task_window', { workspaceId, sessionId });
}
