import { useCallback, type ReactNode } from 'react';
import type { SurfaceInputRequestAction } from '@topos/plugin-contract';

import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import {
  RequestConfigurationProvider,
  type ConfigurationRenderer,
} from '@/features/conversation/index.js';
import {
  activeCatalogSurfaces,
  type PluginCatalogRow,
} from '@/features/capabilities/data/index.js';

import styles from './plugin-input-request-surfaces.module.css';

interface InputRequestSurfaceBridge {
  readonly previewOrigin?: string | undefined;
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

/** 把配置请求信封路由到声明该表面的插件；平台不读取 payload。 */
export function PluginInputRequestSurfaces(props: {
  readonly bridge?: InputRequestSurfaceBridge | undefined;
  readonly catalog: readonly PluginCatalogRow[];
  readonly children: ReactNode;
}) {
  const { bridge, catalog } = props;
  const render = useCallback<ConfigurationRenderer>(
    ({ request, pendingId, onAction }) => {
      const configuration = request.configuration;
      if (configuration === undefined || bridge === undefined) {
        return undefined;
      }
      const surface = activeCatalogSurfaces(catalog, 'input-request').find(
        (candidate) =>
          candidate.pluginId === configuration.pluginId && candidate.id === configuration.surfaceId,
      );
      if (surface === undefined) {
        return undefined;
      }
      return (
        <div className={styles.surface} data-plugin-input-request-surface="true">
          <PluginSurfaceHost
            active
            bridge={bridge}
            inputRequest={{
              pendingId,
              request,
              answer(action: SurfaceInputRequestAction) {
                onAction(action);
              },
            }}
            surface={surface}
          />
        </div>
      );
    },
    [bridge, catalog],
  );
  return (
    <RequestConfigurationProvider render={render}>{props.children}</RequestConfigurationProvider>
  );
}
