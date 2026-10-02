import { PluginSurfaceHost, type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import {
  activeCatalogSurfaces,
  type PluginCatalogRow,
} from '@/features/capabilities/data/index.js';
import styles from './plugin-diagnostics-surfaces.module.css';

interface DiagnosticsSurfaceBridge {
  readonly previewOrigin?: string | undefined;
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

/** 按清单把插件自有诊断界面嵌入平台诊断区；这里不认识任何插件标识。 */
export function PluginDiagnosticsSurfaces(props: {
  readonly appearance?: AppearancePlatformPort | undefined;
  readonly bridge?: DiagnosticsSurfaceBridge | undefined;
  readonly catalog: readonly PluginCatalogRow[];
}) {
  if (props.bridge === undefined) {
    return null;
  }
  const surfaces = activeCatalogSurfaces(props.catalog, 'settings').filter(
    (surface) => surface.settingsPlacement === 'diagnostics',
  );
  return surfaces.map((surface) => (
    <section
      key={`${surface.pluginId}:${surface.id}`}
      className={styles.surface}
      data-plugin-diagnostics-surface="true"
    >
      <PluginSurfaceHost
        active
        appearance={props.appearance}
        bridge={props.bridge}
        surface={surface}
      />
    </section>
  ));
}

/** 根组合只交平台端口和 catalog；具体 React 装配留在通用插件界面模块。 */
export function pluginDiagnosticsSurfacesOf(
  appearance: AppearancePlatformPort,
  bridge: DiagnosticsSurfaceBridge | undefined,
  catalog: readonly PluginCatalogRow[],
) {
  return <PluginDiagnosticsSurfaces appearance={appearance} bridge={bridge} catalog={catalog} />;
}
