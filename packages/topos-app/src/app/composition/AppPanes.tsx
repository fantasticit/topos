import { pageLocationPort } from '@/app/routing/surface-location-store.js';
const collectionLocation = pageLocationPort('platform:catalog');
import { useMemo } from 'react';

import { PluginCollectionPage } from '@/features/capabilities/index.js';
import type { HostBridge } from '@topos/ui/rpc.js';
import {
  type PluginCommandsRead,
  type RejectedSlashCommand,
} from '@/features/capabilities/model/index.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { type PluginCatalogRow } from '@/features/capabilities/data/index.js';
import { placeRejections } from './plugin-command-placement.js';

// eslint-disable-next-line complexity -- 插件页按能力来源渐进展示，可选端口均需独立降级。
export function PluginsPane(props: {
  readonly bridge?: HostBridge | undefined;
  readonly modes?: readonly { readonly id: string; readonly label: string }[] | undefined;
  readonly onMode?: ((id: string) => void) | undefined;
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
  const rejections = useMemo(() => new Map([...placed.catalog, ...placed.capability]), [placed]);
  return (
    <PluginCollectionPage
      location={collectionLocation}
      bridge={props.bridge}
      catalog={props.pluginCatalog ?? []}
      capabilities={props.capabilities ?? []}
      onConfigure={props.onOpenPluginConfig}
      onSetEnabled={props.onSetCapabilityEnabled}
      read={props.pluginCommandsRead}
      onRetryCommands={props.onRetryPluginCommands}
      rejections={rejections}
      orphans={placed.orphan}
      modes={props.modes}
      onMode={props.onMode}
    />
  );
}
