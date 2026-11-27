import { surfaceIdentity, surfaceKey } from '@/app/routing/surface-identity.js';
import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import { RetainedSurfaceFrame, useRetainedSurfaces } from '@/app/routing/surface-retention.js';
import {
  activeCatalogSurfaces,
  type PluginCatalogRow,
  type PluginCatalogSurface,
} from '@/features/capabilities/data/index.js';
import type { PluginSettingsPlatform } from './PluginSettingsPane.js';
import { PluginSettingsPane } from './PluginSettingsPane.js';
import type { SettingsNavSection, SettingsPane } from './settings-nav.js';
import styles from './app-settings.module.css';

interface Props {
  /** 设置关闭时没有活动栏目：全部隐藏。 */
  readonly open: boolean;
  readonly nav: readonly SettingsNavSection[];
  readonly pane: SettingsPane;
  readonly catalog: readonly PluginCatalogRow[];
  readonly platform: PluginSettingsPlatform;
  readonly onDismiss: () => void;
}

type Item =
  | {
      readonly kind: 'pane';
      readonly pane: string;
      readonly parent?: string;
      readonly surface: PluginCatalogSurface;
    }
  | { readonly kind: 'diagnostics'; readonly surface: PluginCatalogSurface };

/**
 * 设置壳里插件那几格的统一保留层（外壳首次打开后常驻）：左栏插件栏目，以及「诊断」栏目里
 * 插件自有的诊断块。访问过的隐藏保留，跨栏目、跨「关闭—重开」，不按数量、不按时间淘汰；
 * 插件停用或包摘要变化即卸载。工作区只决定命中哪一条，旧工作区的条目隐藏着、切回命中。
 * 连接不再进键：重连后由承载器续期判定，宿主没重启时不重载。
 */
export function RetainedSettingsSurfaces(props: Props) {
  const workspace = props.platform.workspace;
  const items: Item[] = [
    ...props.nav
      .flatMap((section) => section.items)
      .flatMap((item) =>
        item.surface === undefined
          ? []
          : [
              {
                kind: 'pane' as const,
                pane: item.key,
                ...(item.parent === undefined ? {} : { parent: item.parent }),
                surface: item.surface,
              },
            ],
      ),
    ...activeCatalogSurfaces(props.catalog, 'settings')
      .filter((surface) => surface.settingsPlacement === 'diagnostics')
      .map((surface) => ({ kind: 'diagnostics' as const, surface })),
  ];
  const candidates = items.map((item) => {
    const identity = surfaceIdentity(
      item.kind === 'pane' ? `settings:${item.pane}` : 'settings:diagnostics',
      item.surface,
      props.catalog,
    );
    return {
      key: surfaceKey(identity, workspace?.id),
      identity,
      value: { item, workspace },
      transient: workspace === undefined,
      context: { workspaceId: workspace?.id },
    };
  });
  const active = props.open
    ? candidates
        .filter(({ value: { item } }) =>
          item.kind === 'pane'
            ? item.pane === props.pane || (item.parent === 'model' && props.pane === 'model')
            : props.pane === 'diagnostics',
        )
        .map((candidate) => candidate.key)
    : [];
  const retained = useRetainedSurfaces(active, candidates);
  return retained.map((entry) => {
    const { item } = entry.value;
    const platform = {
      ...props.platform,
      ...(entry.value.workspace === undefined ? {} : { workspace: entry.value.workspace }),
    };
    return (
      <RetainedSurfaceFrame
        key={entry.key}
        visible={entry.visible}
        className={item.kind === 'pane' ? styles.retainedSettingsSurface : undefined}
      >
        {item.kind === 'pane' ? (
          <section data-settings-section={item.pane} tabIndex={-1}>
            {item.parent === 'model' && props.pane === 'model' ? (
              <h2 className={styles.sectionTitle}>{item.surface.title}</h2>
            ) : null}
            <PluginSettingsPane
              surface={item.surface}
              platform={platform}
              visible={entry.visible}
              onDismiss={props.onDismiss}
            />
          </section>
        ) : (
          <section className={styles.diagnosticsSurface} data-plugin-diagnostics-surface="true">
            <PluginSurfaceHost
              active
              /* 独立设置壳覆盖工作栏：断连说明由界面自己这一处给出。 */
              coversWorkbar
              visible={entry.visible}
              appearance={platform.appearance}
              bridge={platform.bridge}
              surface={item.surface}
            />
          </section>
        )}
      </RetainedSurfaceFrame>
    );
  });
}
