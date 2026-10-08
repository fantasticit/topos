import { PluginSurfaceHost, type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import {
  activeCatalogSurfaces,
  type PluginCatalogRow,
} from '@/features/capabilities/data/index.js';

import styles from './plugin-composer-addons.module.css';

interface ComposerAddonBridge {
  readonly previewOrigin?: string | undefined;
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

interface ComposerConversation {
  readonly sessionId: string;
  readonly title: string;
  readonly pulse: number;
  readonly phase: string;
}

/** 按插件目录装配输入区扩展；应用不识别插件标识，也不持有插件状态。 */
export function PluginComposerAddons(props: {
  readonly appearance?: AppearancePlatformPort | undefined;
  readonly bridge?: ComposerAddonBridge | undefined;
  readonly catalog: readonly PluginCatalogRow[];
  readonly conversation?: ComposerConversation | undefined;
}) {
  if (props.bridge === undefined) {
    return null;
  }
  // 浮层布局的那几块画在工具条上（`PluginComposerToolbar`），不在这一行里。
  const surfaces = activeCatalogSurfaces(props.catalog, 'composer-addon').filter(
    (surface) => surface.layout !== 'popover',
  );
  if (surfaces.length === 0) {
    return null;
  }
  return (
    <div className={styles.addons} data-plugin-composer-addons="true">
      {surfaces.map((surface) => (
        <section
          key={`${surface.pluginId}:${surface.id}`}
          className={styles.addon}
          data-plugin-composer-addon={surface.id}
        >
          <PluginSurfaceHost
            active
            appearance={props.appearance}
            bridge={props.bridge}
            {...(props.conversation === undefined ? {} : { conversation: props.conversation })}
            surface={surface}
          />
        </section>
      ))}
    </div>
  );
}

/** 根组合只传会话事实；对象形态与缺席分支由通用插件界面模块收口。 */
export function pluginComposerAddonsOf(
  appearance: AppearancePlatformPort,
  bridge: ComposerAddonBridge | undefined,
  catalog: readonly PluginCatalogRow[],
  current:
    | { readonly sessionId: string; readonly title?: string | undefined; readonly phase: string }
    | undefined,
  pulse: number,
) {
  return (
    <PluginComposerAddons
      appearance={appearance}
      {...(bridge === undefined ? {} : { bridge })}
      catalog={catalog}
      {...(current === undefined
        ? {}
        : {
            conversation: {
              sessionId: current.sessionId,
              title: current.title ?? '',
              pulse,
              phase: current.phase,
            },
          })}
    />
  );
}
