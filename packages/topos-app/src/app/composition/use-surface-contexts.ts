import { useMemo } from 'react';

import type { SurfaceContexts } from '@/app/routing/surface-retention.js';

interface LiveFacts {
  readonly connected: boolean;
  readonly bootstrapped: boolean;
  readonly openedWorkspaceId: string | null;
  readonly workspaces: readonly { readonly id: string }[];
  readonly sessions: readonly { readonly sessionId: string; readonly workspaceId: string }[];
}

/**
 * 插件界面保留层要的存在性：平台此刻知道的工作区与会话。只在连上、开场完成、工作区已打开时给；
 * 其余时候给 `null`，保留层就不按存在性释放（没连上时的清单是旧的，「没列出」不等于「已删除」）。
 * 会话清单只对列过的工作区作数：已打开的那个，以及清单里出现过会话的那些。
 */
export function useSurfaceContexts(live: LiveFacts): SurfaceContexts | null {
  const { connected, bootstrapped, openedWorkspaceId, workspaces, sessions } = live;
  return useMemo(() => {
    if (!connected || !bootstrapped || openedWorkspaceId === null) {
      return null;
    }
    return {
      workspaces: new Set(workspaces.map((workspace) => workspace.id)),
      sessions: new Set(sessions.map((session) => session.sessionId)),
      listedWorkspaces: new Set([
        openedWorkspaceId,
        ...sessions.map((session) => session.workspaceId),
      ]),
    };
  }, [connected, bootstrapped, openedWorkspaceId, workspaces, sessions]);
}
