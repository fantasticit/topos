import { useEffect, useMemo, useState } from 'react';

import type { AppState } from '@/app/composition/app-state.js';
import { createWorkspaceBrowserPort } from '@/features/workspaces/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { useWorkspaceNavigation } from './use-workspace-navigation.js';

export function useWorkspaceFileColumn(
  state: AppState,
  bridge: HostBridge | undefined,
  view: ReturnType<typeof useWorkspaceNavigation>,
) {
  const [scope, setScope] = useState<{ workspaceId: string; sessionId: string } | null>(null);
  const browser = useMemo(
    () => (bridge ? createWorkspaceBrowserPort(bridge) : undefined),
    [bridge],
  );
  const open =
    state.route === 'transcript' &&
    state.workspaceId !== null &&
    state.currentSessionId !== null &&
    scope?.workspaceId === state.workspaceId &&
    scope.sessionId === state.currentSessionId;

  useEffect(() => setScope(null), [state.route, state.currentSessionId, state.workspaceId]);
  useEffect(() => {
    if (view.visiblePreview !== null) {
      setScope(null);
    }
  }, [view.visiblePreview]);

  return {
    toggle: () => {
      if (open) {
        setScope(null);
        return;
      }
      view.dismissPagePreview();
      view.setTranscriptPreview(null);
      if (state.workspaceId && state.currentSessionId) {
        setScope({ workspaceId: state.workspaceId, sessionId: state.currentSessionId });
      }
    },
    files:
      open && state.workspaceId
        ? { browser, workspaceId: state.workspaceId, onClose: () => setScope(null) }
        : undefined,
  };
}
