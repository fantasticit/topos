import { useEffect, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

/** 只消费宿主签发的不透明句柄，不依赖宿主路由或其他插件标识。 */
export function useResourceNavigation(client: PluginSurfaceClient) {
  const [handle, setHandle] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setHandle(undefined);
    setFailed(false);
    void client.call('navigation.targets').then(
      (reply) => {
        if (!active || typeof reply !== 'object' || reply === null) {
          return;
        }
        const targets = (reply as { targets?: Record<string, unknown> }).targets;
        if (typeof targets?.resources === 'string' && targets.resources !== '') {
          setHandle(targets.resources);
        }
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [client]);
  return {
    available: handle !== undefined,
    failed,
    open: () => {
      if (handle === undefined) {
        return;
      }
      setFailed(false);
      void client.call('navigation.open', { handle }).catch(() => setFailed(true));
    },
  };
}
