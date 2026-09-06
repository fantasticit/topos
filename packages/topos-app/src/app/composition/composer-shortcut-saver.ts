import { rememberComposerSendShortcut } from '@/app/composition/host-commands.js';
import { type LiveAction } from '@/app/composition/live-state.js';
import type { ComposerSendShortcut } from '@/features/preferences/model/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { reportTo } from '@/shared/lib/report-error.js';

export function composerShortcutSaverOf(
  bridge: HostBridge | undefined,
  dispatch: (action: LiveAction) => void,
): ((shortcut: ComposerSendShortcut) => void) | undefined {
  if (bridge === undefined) {
    return undefined;
  }
  return (shortcut) => {
    void rememberComposerSendShortcut(bridge, shortcut).catch(reportTo(dispatch));
  };
}
