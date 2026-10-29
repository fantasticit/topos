import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';
import type { PluginSettingsPlatform } from './PluginSettingsPane.js';
import { PluginSettingsPane } from './PluginSettingsPane.js';
import type { SettingsNavSection, SettingsPane } from './settings-nav.js';
import { useRouteSurfaceCache } from './use-route-surface-cache.js';
import styles from './app-settings.module.css';

interface Props {
  readonly nav: readonly SettingsNavSection[];
  readonly pane: SettingsPane;
  readonly catalog: readonly PluginCatalogRow[];
  readonly platform: PluginSettingsPlatform;
  readonly onDismiss: () => void;
}

/**
 * 设置弹窗存续期间保留访问过的插件栏目。键包含插件摘要与工作区；
 * 两者变化时丢弃旧会话，隐藏栏目暂停订阅并退出键盘导航。
 */
export function RetainedSettingsSurfaces(props: Props) {
  const items = props.nav
    .flatMap((section) => section.items)
    .flatMap((item) => {
      const surface = item.surface;
      if (surface === undefined) {
        return [];
      }
      const digest = props.catalog.find((plugin) => plugin.id === surface.pluginId)?.digest;
      return [
        {
          pane: item.key,
          surface,
          key: JSON.stringify([
            item.key,
            surface.pluginId,
            surface.id,
            digest,
            props.platform.workspace?.id,
          ]),
        },
      ];
    });
  const activeKey = items.find((item) => item.pane === props.pane)?.key;
  const retained = useRouteSurfaceCache(activeKey, items.map((item) => item.key).join('\n'));
  return items.map((item) => {
    const generation = retained.get(item.key);
    if (generation === undefined) {
      return null;
    }
    const visible = item.key === activeKey;
    return (
      <div
        key={`${item.key}:${generation}`}
        className={styles.retainedSettingsSurface}
        hidden={!visible}
        inert={!visible}
      >
        <PluginSettingsPane
          surface={item.surface}
          platform={props.platform}
          visible={visible}
          onDismiss={props.onDismiss}
        />
      </div>
    );
  });
}
