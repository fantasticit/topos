import { ExternalConnectorCenter } from '@/features/connectors/index.js';
import { type ConnectorPort } from '@/features/connectors/model/index.js';
import { Tabs } from 'antd';
import { Link, Plug, PuzzlePiece } from '@phosphor-icons/react';
import { useState } from 'react';

import { CapabilityPane, KernelPluginPane } from '@/features/capabilities/index.js';
import {
  type KernelPluginListing,
  type KernelPluginRemoval,
  type KernelPluginRevocation,
  type RejectedSlashCommand,
} from '@/features/capabilities/model/index.js';
import { McpCenter } from '@/features/mcp/index.js';
import { type McpPort } from '@/features/mcp/model/index.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';
import styles from '../../shared/ui/panes.module.css';
import { PluginCatalogPane, type CatalogSurfaceBridge } from './PluginCatalogPane.js';
import type { AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';

// eslint-disable-next-line complexity -- 插件页按能力来源渐进展示，可选端口均需独立降级。
export function ConnectorsPane(props: {
  appearance?: AppearancePlatformPort | undefined;
  /**
   * 各个能力块。**与内核级插件分开的字段**，不是同一张表的两半——见 `CapabilityPane`。
   */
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
   * **内核级插件**：运行时从 `<home>/plugins/` 装进来的那些。与能力块分开
   * （见 `KernelPluginPane`），它唯一的闸是用户的一次点头。**空表即整组不出现**。
   */
  kernelPlugins?: KernelPluginListing | undefined;
  /**
   * 插件带来了、但**没生效**的那些斜杠命令，各带一句宿主写的理由。
   *
   * **摆在这一页而不是输入框旁边**：用户装了插件、命令没出现，他来的是这一页；
   * 而输入框旁边那条提示只有一格，几条被拒会互相盖掉，最后只剩一条。
   * **不给即那一组不出现**，不是摆一块"暂无"。
   */
  commandRejections?: readonly RejectedSlashCommand[] | undefined;
  /** 批准并加载一个内核插件。**不给即只能看不能批**——那正是"拒绝是默认"。 */
  onApproveKernelPlugin?: ((id: string, digest: string) => void) | undefined;
  /**
   * 停用一个内核插件：把一次点头收回去。
   *
   * 与上面那条分成两个字段而不是一个开关：两者的后果完全不对称（一个是授予 core
   * 的全部权限，一个是撤销），措辞、确认文案与失败时该说的话都不一样。
   */
  onRevokeKernelPlugin?: ((id: string) => Promise<KernelPluginRevocation | undefined>) | undefined;
  onRemoveKernelPlugin?: ((id: string) => Promise<KernelPluginRemoval | undefined>) | undefined;
  /** 拨一个能力块。**不给即整组只读**——摆一个点了没反应的开关比不摆更糟。 */
  onSetCapabilityEnabled?: ((id: string, enabled: boolean) => void) | undefined;
  /** 用户级 MCP 服务。外部能力与技能、插件在同一管理入口并列呈现。 */
  mcp?: McpPort | undefined;
  connectors?: ConnectorPort | undefined;
  onConnectorDraft?: ((text: string, workspaceId: string) => void) | undefined;
  defaultTab?: 'plugins' | 'mcp' | 'connectors';
  /** 主页面拆分后的展示范围；省略时保留完整目录，供嵌入场景兼容。 */
  page?: 'all' | 'plugins';
}) {
  const [tab, setTab] = useState<string>(props.defaultTab ?? 'plugins');
  const removeKernelPlugin =
    props.onRemoveKernelPlugin === undefined
      ? undefined
      : (id: string): Promise<KernelPluginRemoval | undefined> => props.onRemoveKernelPlugin!(id);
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
             * **两组，不是一张表。** 上面是待批的内核级插件（运行时从
             * `<home>/plugins/` 发现，批一次即 `import`，**收不回来**），下面是随
             * Topos 一起编译进来的能力块（停用 = 下次运行不装，随时拨得回来）。
             * 两者同进程、同信任级，分开画的理由写在 `CapabilityPane` 的头上。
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
                  {/*
                   * **内核级插件排在最前**：它是这一页上唯一一组"点一下就获得
                   * core 全部权限"的东西，而待批的那些正是用户来这一页要处理的事。
                   */}
                  <KernelPluginPane
                    plugins={props.kernelPlugins?.plugins ?? []}
                    rejected={props.kernelPlugins?.rejected ?? []}
                    commandRejections={props.commandRejections ?? []}
                    {...(props.onApproveKernelPlugin === undefined
                      ? {}
                      : { onApprove: props.onApproveKernelPlugin })}
                    {...(props.onRevokeKernelPlugin === undefined
                      ? {}
                      : { onRevoke: props.onRevokeKernelPlugin })}
                    {...(removeKernelPlugin === undefined ? {} : { onRemove: removeKernelPlugin })}
                  />
                  <PluginCatalogPane
                    appearance={props.appearance}
                    bridge={props.bridge}
                    catalog={props.pluginCatalog ?? []}
                    knownPackageNames={(props.capabilities ?? []).map(
                      (capability) => capability.packageName,
                    )}
                  />
                  <CapabilityPane
                    capabilities={props.capabilities ?? []}
                    models={props.models ?? []}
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
          ...(props.mcp === undefined
            ? []
            : [
                {
                  key: 'connectors',
                  label: (
                    <span className={styles.tabLabel} data-tab="connectors">
                      <Link size={14} />
                      连接器
                    </span>
                  ),
                  children: <ExternalConnectorCenter port={props.mcp} />,
                },
                {
                  key: 'mcp',
                  label: (
                    <span className={styles.tabLabel} data-tab="mcp">
                      <Plug size={14} />
                      MCP
                    </span>
                  ),
                  children: <McpCenter port={props.mcp} />,
                },
              ]),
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
