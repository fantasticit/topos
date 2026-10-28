import { useMemo } from 'react';
import type { SurfaceActivity } from './plugin-surface-activity.js';
import type { PluginSurfaceBridge } from './plugin-surface-host-types.js';
import { surfaceSessionOf, type SurfaceSession } from './plugin-surface-session.js';

/** 更新调用凭证，不重挂载已加载的界面；并发调用共用一次签发。 */
export function createSurfaceSessionToken(
  bridge: Pick<PluginSurfaceBridge, 'call'>,
  target: { pluginId: string; surfaceId: string },
  initial: SurfaceSession,
) {
  let current = initial;
  let pending: Promise<string> | undefined;
  return async (): Promise<string> => {
    if (current.expiresAt !== undefined && Date.now() + 5000 < current.expiresAt) {
      return current.sessionToken;
    }
    pending ??= bridge
      .call('plugin.surface.open', target)
      .then((value) => {
        const next = surfaceSessionOf(value);
        if (next === null || next.expiresAt === undefined || next.expiresAt <= Date.now()) {
          throw new Error('插件界面连接未能更新，请重试。');
        }
        current = next;
        return next.sessionToken;
      })
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };
}

export function useSurfaceSessionToken(
  bridge: Pick<PluginSurfaceBridge, 'call'> | undefined,
  surface: { pluginId: string; id: string },
  session: SurfaceSession | null,
  activity: SurfaceActivity,
) {
  return useMemo(() => {
    if (bridge === undefined || session === null) {
      return undefined;
    }
    const token = createSurfaceSessionToken(
      bridge,
      { pluginId: surface.pluginId, surfaceId: surface.id },
      session,
    );
    return () => activity.run(token);
  }, [bridge, surface.pluginId, surface.id, session, activity]);
}
