import type { HostBridge } from '@topos/ui/rpc.js';
import { digestOf } from '@/app/routing/surface-identity.js';
import { PluginSurfaceHost, type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import {
  activeCatalogSurfaces,
  type PluginCatalogRow,
} from '@/features/capabilities/data/index.js';
import { ownRoutesOf, PluginPanelLayer } from '@/app/composition/PluginPanelLayer.js';
import type { ComponentProps } from 'react';
import { ClientNotificationsContext } from '@/app/routing/plugin-surface-notifications.js';
import styles from './plugin-feedback.module.css';

/** 面板与全局反馈共用运行期平台端口，由这一层统一挂载。 */
export function PluginFeedbackLayer(
  props: ComponentProps<typeof PluginPanelLayer> & { clientNotifications?: boolean },
) {
  return (
    <ClientNotificationsContext.Provider value={props.clientNotifications ?? false}>
      <PluginPanelLayer {...props}>
        <PluginFeedback
          catalog={props.catalog}
          bridge={props.bridge}
          appearance={props.appearance}
          onOpenPluginConfig={props.onOpenPluginConfig}
          onOpenRoute={(id) => props.onOpenRoute?.(id)}
        />
        {props.children}
      </PluginPanelLayer>
    </ClientNotificationsContext.Provider>
  );
}

/** 进程界面反馈独立于路由和会话挂载，平台不解释插件内容。 */
export function PluginFeedback(props: {
  catalog: readonly PluginCatalogRow[];
  bridge?: HostBridge | undefined;
  appearance?: AppearancePlatformPort | undefined;
  onOpenRoute: (id: string) => void;
  onOpenPluginConfig?: ((pluginId: string) => void) | undefined;
}) {
  return (
    <>
      {activeCatalogSurfaces(props.catalog, 'app-feedback').map((surface) => (
        <section
          key={`${surface.pluginId}:${surface.id}:${digestOf(props.catalog, surface.pluginId)}`}
          className={styles.feedback}
        >
          <PluginSurfaceHost
            active
            surface={surface}
            bridge={props.bridge}
            appearance={props.appearance}
            navigation={ownRoutesOf(
              props.catalog,
              surface.pluginId,
              props.onOpenRoute,
              props.onOpenPluginConfig,
            )}
          />
        </section>
      ))}
    </>
  );
}
