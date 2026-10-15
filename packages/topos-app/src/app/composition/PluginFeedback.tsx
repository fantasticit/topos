import type { HostBridge } from '@topos/ui/rpc.js';
import { PluginSurfaceHost, type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import {
  activeCatalogSurfaces,
  type PluginCatalogRow,
} from '@/features/capabilities/data/index.js';
import { ownRoutesOf } from '@/app/composition/PluginPanelLayer.js';
import styles from './plugin-feedback.module.css';

/** 进程界面反馈独立于路由和会话挂载，平台不解释插件内容。 */
export function PluginFeedback(props: {
  catalog: readonly PluginCatalogRow[];
  bridge?: HostBridge | undefined;
  appearance?: AppearancePlatformPort | undefined;
  onOpenRoute: (id: string) => void;
}) {
  return (
    <>
      {activeCatalogSurfaces(props.catalog, 'app-feedback').map((surface) => (
        <section key={`${surface.pluginId}:${surface.id}`} className={styles.feedback}>
          <PluginSurfaceHost
            active
            surface={surface}
            bridge={props.bridge}
            appearance={props.appearance}
            navigation={ownRoutesOf(props.catalog, surface.pluginId, props.onOpenRoute)}
          />
        </section>
      ))}
    </>
  );
}
