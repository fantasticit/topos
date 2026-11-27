import type { WindowLifecycleIdentity } from '@topos/plugin-ui-api';
import { fileDialogInvoke } from './native-invoke.js';

export const contentWindow = {
  discard: async (label: string) => {
    await fileDialogInvoke(window)?.('desktop_content_window_discard', { label });
  },
  reveal: async (windowId: string) => {
    await fileDialogInvoke(window)?.('desktop_content_window_reveal', { windowId });
  },
  available: () => fileDialogInvoke(window) !== undefined,
  identity: async () =>
    (await fileDialogInvoke(window)?.(
      'desktop_window_identity_read',
    )) as WindowLifecycleIdentity | null,
  create: async (surfaceRef: string) =>
    (await fileDialogInvoke(window)?.('desktop_content_window_create', { surfaceRef })) as string,
  target: async (label: string) =>
    (await fileDialogInvoke(window)?.('desktop_content_window_target', { label })) as string,
  show: async () => {
    await fileDialogInvoke(window)?.('desktop_content_window_show');
  },
};
