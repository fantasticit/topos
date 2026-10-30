import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';
import type { PluginSettingsPlatform } from './PluginSettingsPane.js';
import { PluginSettingsPane } from './PluginSettingsPane.js';
import type { SettingsNavSection, SettingsPane } from './settings-nav.js';
import { useRouteSurfaceCache } from './use-route-surface-cache.js';
import styles from './app-settings.module.css';

interface Props {
  /** 弹窗关闭时没有活动栏目：全部隐藏，上一个活动栏目从此刻起计保留期。 */
  readonly open: boolean;
  readonly nav: readonly SettingsNavSection[];
  readonly pane: SettingsPane;
  readonly catalog: readonly PluginCatalogRow[];
  readonly platform: PluginSettingsPlatform;
  readonly onDismiss: () => void;
}

const connections = new WeakMap<object, number>();
let lastConnection = 0;

/**
 * 连接代次：宿主桥对象的身份。重连（含宿主重启）时壳换一条新桥，旧会话的 token 与端口
 * 在新宿主那边都不认，旧页面必须整体作废，而不是挂着旧端口等用户回来。
 */
function connectionOf(bridge: object | undefined): number {
  if (bridge === undefined) {
    return 0;
  }
  let id = connections.get(bridge);
  if (id === undefined) {
    lastConnection += 1;
    id = lastConnection;
    connections.set(bridge, id);
  }
  return id;
}

/**
 * 保留访问过的插件栏目，跨栏目切换，也跨「关闭—重开」（外壳首次打开后常驻，S3）。
 * 键包含插件摘要、工作区与连接代次；任一变化即丢弃旧会话。隐藏栏目暂停订阅并退出键盘导航。
 */
export function RetainedSettingsSurfaces(props: Props) {
  const connection = connectionOf(props.platform.bridge);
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
            connection,
          ]),
        },
      ];
    });
  const activeKey = props.open ? items.find((item) => item.pane === props.pane)?.key : undefined;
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
