import { useEffect, useMemo, useState } from 'react';

import type { AppState } from '@/app/composition/app-state.js';
import { createWorkspaceBrowserPort, revealWorkspace } from '@/features/workspaces/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

export function useWorkspaceFileColumn(state: AppState, bridge: HostBridge | undefined) {
  const [scope, setScope] = useState<{ workspaceId: string; sessionId: string } | null>(null);
  const browser = useMemo(
    () => (bridge ? createWorkspaceBrowserPort(bridge) : undefined),
    [bridge],
  );
  const isOpen =
    state.route === 'transcript' &&
    state.workspaceId !== null &&
    state.currentSessionId !== null &&
    scope?.workspaceId === state.workspaceId &&
    scope.sessionId === state.currentSessionId;
  const workspaceId = state.workspaceId;
  const onRevealWorkspace =
    bridge && workspaceId ? () => revealWorkspace(bridge, workspaceId) : undefined;

  useEffect(() => {
    if (
      scope !== null &&
      (state.route !== 'transcript' ||
        scope.workspaceId !== state.workspaceId ||
        scope.sessionId !== state.currentSessionId)
    ) {
      setScope(null);
    }
  }, [scope, state.route, state.currentSessionId, state.workspaceId]);
  const close = () => setScope(null);
  const open = () => {
    if (state.workspaceId && state.currentSessionId) {
      setScope({ workspaceId: state.workspaceId, sessionId: state.currentSessionId });
    }
  };
  return {
    open,
    close,
    toggle: () => {
      if (isOpen) {
        setScope(null);
        return;
      }
      open();
    },
    files:
      isOpen && workspaceId
        ? {
            browser,
            workspaceId,
            onClose: () => setScope(null),
            onRevealWorkspace,
          }
        : undefined,
  };
}
