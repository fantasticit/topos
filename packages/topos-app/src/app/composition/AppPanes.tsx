import { Tabs } from 'antd';
import { PuzzlePiece } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';

import { CapabilityPane, PluginCommandsAlert } from '@/features/capabilities/index.js';
import {
  type PluginCommandsRead,
  type RejectedSlashCommand,
} from '@/features/capabilities/model/index.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';
import styles from '../../shared/ui/panes.module.css';
import { PluginCatalogPane, type CatalogSurfaceBridge } from './PluginCatalogPane.js';
import { placeRejections } from './plugin-command-placement.js';
import type { AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';

// eslint-disable-next-line complexity -- 插件页按能力来源渐进展示，可选端口均需独立降级。
export function PluginsPane(props: {
  appearance?: AppearancePlatformPort | undefined;
  /** 各个能力块（「内置插件」一组）。 */
  capabilities?: readonly CapabilityRow[];
  pluginCatalog?: readonly PluginCatalogRow[];
  bridge?: CatalogSurfaceBridge | undefined;
  /**
   * 可选的模型档案。能力卡片的模型摘要与配置弹窗使用这份清单；指派仍跟着插件走，
   * 不让用户去「设置 → 模型」寻找另一处入口。
   */
  models?: readonly ListedModel[] | undefined;
  /** 给一块能力指派（或取消指派）模型。**不给即只显示不给改**。 */
  onSetCapabilityModel?:
    ((id: string, key: string, profileId: string | null) => boolean | Promise<boolean>) | undefined;
  /**
   * 插件带来了、但**没生效**的那些斜杠命令。
   *
   * **摆在这一页、挂在提供方那张卡里**：用户装了插件、命令没出现，他来的是这一页
   * （design §23.6）。归属与理由由 `placeRejections` 一处算出。
   */
  commandRejections?: readonly RejectedSlashCommand[] | undefined;
  /** 命令表读得怎么样。`failed` / `stale` 时页签正文顶部出现错误提示。 */
  pluginCommandsRead?: PluginCommandsRead | undefined;
  /** 重新读一次命令表。不给即错误提示里没有「重试」。 */
  onRetryPluginCommands?: (() => Promise<void>) | undefined;
  /** 拨一个能力块。**不给即整组只读**——摆一个点了没反应的开关比不摆更糟。 */
  onSetCapabilityEnabled?: ((id: string, enabled: boolean) => void | Promise<void>) | undefined;
  defaultTab?: 'plugins';
  /** 主页面拆分后的展示范围；省略时保留完整目录，供嵌入场景兼容。 */
  page?: 'all' | 'plugins';
}) {
  const [tab, setTab] = useState<string>(props.defaultTab ?? 'plugins');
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
    <section data-view="plugins" className={styles.pluginPage}>
      <Tabs
        className={styles.pluginTabs ?? ''}
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'plugins',
            label: (
              <span className={styles.tabLabel} data-tab="plugins" data-audit-before-enable="true">
                <PuzzlePiece size={14} />
                插件
              </span>
            ),
            /*
             * **两组，不是一张表**（design §23.6）：上面是带设置页面的「可配置的插件」，
             * 下面是随应用发布的「内置插件」（启用与停用都在这一组）。
             */
            children:
              (
                /*
                 * **页签正文是一个单列栈，行距恒为 `--space-tab-body`**
                 * （`rules/ux-design-principles.md` 五之二）。此前这里是两个平铺的
                 * 兄弟，组与组之间那一跳由 `.wrap` 自己那条 `margin-bottom: 20px`
                 * 决定，而页签线到正文是 16px。
                 */
                <div className={styles.tabBody ?? ''} data-tab-body="plugins">
                  {readFailed ? (
                    <PluginCommandsAlert
                      stale={props.pluginCommandsRead === 'stale'}
                      onRetry={props.onRetryPluginCommands}
                    />
                  ) : null}
                  <PluginCatalogPane
                    appearance={props.appearance}
                    bridge={props.bridge}
                    catalog={props.pluginCatalog ?? []}
                    knownPackageNames={(props.capabilities ?? []).map(
                      (capability) => capability.packageName,
                    )}
                    commandRejections={placed.catalog}
                    orphanRejections={placed.orphan}
                  />
                  <CapabilityPane
                    capabilities={props.capabilities ?? []}
                    models={props.models ?? []}
                    commandRejections={placed.capability}
                    {...(props.onSetCapabilityEnabled === undefined
                      ? {}
                      : { onSetEnabled: props.onSetCapabilityEnabled })}
                    {...(props.onSetCapabilityModel === undefined
                      ? {}
                      : { onSetModel: props.onSetCapabilityModel })}
                  />
                </div>
              ),
          },
          /*
           * **召唤那两档搬走了**（`topos-agent-ia` 第 4 步）：已安装的 Agent 落
           * 「智能体 → Agent」，已安装的小队落「智能体 → Agent 小队」。这一页现在
           * 只回答「装了什么扩展能力」，不再同时回答「我有哪些 Agent」。
           */
        ]}
      />
      <div data-store="false" data-remote-catalog="false" hidden />
    </section>
  );
}
