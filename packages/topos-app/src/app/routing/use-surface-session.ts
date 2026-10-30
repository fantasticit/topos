import { useEffect, useRef, useState } from 'react';

import type { SurfaceActivity } from './plugin-surface-activity.js';
import type { PluginSurfaceBridge } from './plugin-surface-host-types.js';
import type { SurfaceFailureReason } from './plugin-surface-load.js';
import {
  pluginSurfaceUrl,
  surfaceSessionOf,
  type SurfaceSession,
} from './plugin-surface-session.js';
import { useSurfaceSessionToken } from './plugin-surface-token.js';

/**
 * 承载器的会话一段：向宿主签发界面会话，并给 control 调用提供凭证。签发失败与地址无效都落成
 * 失败原因，交给承载器画失败态；`retry` 换一次尝试。
 */
export function useSurfaceSession(input: {
  readonly active: boolean;
  readonly bridge: PluginSurfaceBridge | undefined;
  readonly surface: { readonly pluginId: string; readonly id: string };
  readonly activity: SurfaceActivity;
  /** 每换一次会话（含首次）在签发前调用，用来清掉上一次会话的就绪状态。 */
  readonly onReset: () => void;
}) {
  const { active, bridge, surface, activity } = input;
  const reset = useRef(input.onReset);
  reset.current = input.onReset;
  const [session, setSession] = useState<SurfaceSession | null>(null);
  const sessionToken = useSurfaceSessionToken(bridge, surface, session, activity);
  const [failure, setFailure] = useState<SurfaceFailureReason | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setSession(null);
    setFailure(null);
    reset.current();
    if (!active || bridge === undefined) {
      return;
    }
    let disposed = false;
    void bridge
      .call('plugin.surface.open', {
        pluginId: surface.pluginId,
        surfaceId: surface.id,
      })
      .then((value) => {
        const parsed = surfaceSessionOf(value);
        if (disposed) {
          return;
        }
        if (
          parsed !== null &&
          pluginSurfaceUrl(bridge.previewOrigin, parsed.path, parsed.execution) !== null
        ) {
          setSession(parsed);
          return;
        }
        setFailure(parsed === null ? 'open' : 'address');
      })
      .catch(() => {
        if (!disposed) {
          setFailure('open');
        }
      });
    return () => {
      disposed = true;
    };
  }, [attempt, active, bridge, surface.id, surface.pluginId]);

  return {
    session,
    sessionToken,
    failure,
    setFailure,
    attempt,
    retry: () => setAttempt((previous) => previous + 1),
  };
}
