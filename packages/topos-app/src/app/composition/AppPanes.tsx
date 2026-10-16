import { useMemo } from 'react';

import { CapabilityPane, PluginCommandsAlert } from '@/features/capabilities/index.js';
import {
  type PluginCommandsRead,
  type RejectedSlashCommand,
} from '@/features/capabilities/model/index.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { pluginConfigEntries, type PluginCatalogRow } from '@/features/capabilities/data/index.js';
import styles from '../../shared/ui/panes.module.css';
import { PluginCatalogPane } from './PluginCatalogPane.js';
import { placeRejections } from './plugin-command-placement.js';
import { useRestoreConfigFocus } from './use-restore-focus.js';

// eslint-disable-next-line complexity -- 插件页按能力来源渐进展示，可选端口均需独立降级。
export function PluginsPane(props: {
  /** 各个能力块（「内置插件」一组）。 */
  capabilities?: readonly CapabilityRow[];
  pluginCatalog?: readonly PluginCatalogRow[];
  /** 可选的模型档案。能力卡片的模型摘要读这份清单；指派在配置二级页的「模型」一节里完成。 */
  models?: readonly ListedModel[] | undefined;
  /** 卡片上的「配置」：进入该插件的配置二级页。不给即整页不摆「配置」。 */
  onOpenPluginConfig?: ((pluginId: string) => void) | undefined;
  /**
   * 插件带来了、但**没生效**的那些斜杠命令。
   *
   * **摆在这一页、挂在提供方那张卡里**：用户装了插件、命令没出现，他来的是这一页
   * （design §23.6）。归属与理由由 `placeRejections` 一处算出。
   */
  commandRejections?: readonly RejectedSlashCommand[] | undefined;
  /** 命令表读得怎么样。`failed` / `stale` 时正文顶部出现错误提示。 */
  pluginCommandsRead?: PluginCommandsRead | undefined;
  /** 重新读一次命令表。不给即错误提示里没有「重试」。 */
  onRetryPluginCommands?: (() => Promise<void>) | undefined;
  /** 拨一个能力块。**不给即整组只读**——摆一个点了没反应的开关比不摆更糟。 */
  onSetCapabilityEnabled?: ((id: string, enabled: boolean) => void | Promise<void>) | undefined;
  /** 主页面拆分后的展示范围；省略时保留完整目录，供嵌入场景兼容。 */
  page?: 'all' | 'plugins';
  /** 刚从这个插件的配置二级页返回：挂载后把焦点还给它卡片上的「配置」按钮。 */
  restoreFocusTo?: string | undefined;
}) {
  const rootRef = useRestoreConfigFocus<HTMLElement>(props.restoreFocusTo);
  const configEntries = useMemo(
    () =>
      new Map(
        pluginConfigEntries(props.pluginCatalog ?? [], props.capabilities ?? []).map((entry) => [
          entry.pluginId,
          entry,
        ]),
      ),
    [props.pluginCatalog, props.capabilities],
  );
  const canToggle = props.onSetCapabilityEnabled !== undefined;
  const placed = useMemo(
    () =>
      placeRejections({
        rejected: props.commandRejections ?? [],
        catalog: props.pluginCatalog ?? [],
        capabilities: props.capabilities ?? [],
        canToggle,
      }),
    [props.commandRejections, props.pluginCatalog, props.capabilities, canToggle],
  );
  const readFailed = props.pluginCommandsRead === 'failed' || props.pluginCommandsRead === 'stale';
  return (
    <section ref={rootRef} data-view="plugins" className={styles.pluginPage}>
      {/*
       * 页面本身已经由侧边栏「插件」确定位置，单一「插件」页签不再重复导航。
       * 正文仍是一个单列栈：错误提示 → 可配置插件 → 内置插件。
       */}
      <div className={styles.pluginContent ?? ''} data-plugin-page-content="true">
        {readFailed ? (
          <PluginCommandsAlert
            stale={props.pluginCommandsRead === 'stale'}
            onRetry={props.onRetryPluginCommands}
          />
        ) : null}
        <PluginCatalogPane
          catalog={props.pluginCatalog ?? []}
          knownPackageNames={(props.capabilities ?? []).map((capability) => capability.packageName)}
          configEntries={configEntries}
          onOpenConfig={props.onOpenPluginConfig}
          commandRejections={placed.catalog}
          orphanRejections={placed.orphan}
        />
        <CapabilityPane
          capabilities={props.capabilities ?? []}
          models={props.models ?? []}
          commandRejections={placed.capability}
          configEntries={configEntries}
          onOpenConfig={props.onOpenPluginConfig}
          {...(props.onSetCapabilityEnabled === undefined
            ? {}
            : { onSetEnabled: props.onSetCapabilityEnabled })}
        />
      </div>
      <div data-store="false" data-remote-catalog="false" hidden />
    </section>
  );
}
