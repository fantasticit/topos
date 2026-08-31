import { Input, Tabs } from 'antd';
import { Blocks } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { UiServicesFactory } from '@topos/ui-extension';
import type { CapabilityRow, ListedModel } from './live-state.js';
import { CapabilityPane } from './CapabilityPane.js';
import { KernelPluginPane } from './KernelPluginPane.js';
import type {
  KernelPluginRemoval,
  KernelPluginRevocation,
  KernelPluginListing,
} from './kernel-plugin-commands.js';
import type { RejectedSlashCommand } from './plugin-slash-commands.js';
import styles from './app-panes.module.css';
import { BRAND_NAME } from './brand.js';
import { PluginMountPoint, useUiContributions } from './ui-extensions.js';

export function Launchpad(props: { userName?: string | undefined }) {
  const name = (props.userName ?? '').trim();
  return (
    <section data-view="launchpad" data-empty-thread="false" className={styles.launchpad}>
      <h1 className={styles.title} data-launchpad-greeting={name === '' ? 'none' : name}>
        {name === '' ? '和 AI 一起推进工作' : `${name}，和 AI 一起推进工作`}
      </h1>
      <p className={styles.hint}>{BRAND_NAME} 会结合工作区、文件与能力持续完成任务</p>
    </section>
  );
}

/** 宿主只拥有插件授权与能力开关，其余管理页由插件注册。 */
export function ConnectorsPane(props: {
  uiServices?: UiServicesFactory | undefined;
  workspaceId?: string | undefined;
  sessionId?: string | undefined;
  capabilities?: readonly CapabilityRow[];
  models?: readonly ListedModel[] | undefined;
  onSetCapabilityModel?: ((id: string, key: string, profileId: string | null) => void) | undefined;
  kernelPlugins?: KernelPluginListing | undefined;
  commandRejections?: readonly RejectedSlashCommand[] | undefined;
  onApproveKernelPlugin?: ((id: string, digest: string) => void) | undefined;
  onRevokeKernelPlugin?: ((id: string) => Promise<KernelPluginRevocation | undefined>) | undefined;
  onRemoveKernelPlugin?: ((id: string) => Promise<KernelPluginRemoval | undefined>) | undefined;
  onSetCapabilityEnabled?: ((id: string, enabled: boolean) => void) | undefined;
  defaultTab?: string | undefined;
}) {
  const pluginTabs = useUiContributions('panes.tab', 'root');
  const actions = useUiContributions('panes.action', 'root');
  const [selected, setSelected] = useState(props.defaultTab ?? pluginTabs[0]?.id ?? 'plugins');
  useEffect(() => {
    if (props.defaultTab !== undefined) {
      setSelected(props.defaultTab);
    }
  }, [props.defaultTab]);
  const [query, setQuery] = useState('');
  const tab =
    selected === 'plugins' || pluginTabs.some((item) => item.id === selected)
      ? selected
      : 'plugins';
  const input = { workspaceId: props.workspaceId ?? '', sessionId: props.sessionId, query };
  return (
    <section data-view="plugins" className={styles.pluginPage}>
      <header className={styles.pluginIntro}>
        <div>
          <strong>已安装的工作能力</strong>
          <p>统一管理技能、专家、专家团与系统插件。状态和配置只影响后续任务。</p>
        </div>
        <span className={styles.pluginCount}>{props.capabilities?.length ?? 0} 项</span>
      </header>
      <Tabs
        className={styles.pluginTabs ?? ''}
        activeKey={tab}
        onChange={setSelected}
        tabBarExtraContent={
          <div data-catalog-tools="true" className={styles.tools}>
            {actions
              .filter((action) => action.target === tab)
              .map((action) => (
                <PluginMountPoint
                  key={action.id}
                  contribution={action}
                  services={props.uiServices}
                  input={input}
                />
              ))}
            <Input
              value={query}
              aria-label="搜索"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        }
        items={[
          {
            key: 'plugins',
            label: (
              <span className={styles.tabLabel} data-tab="plugins" data-audit-before-enable="true">
                <Blocks size={14} />
                插件
              </span>
            ),
            children: (
              <>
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
                  {...(props.onRemoveKernelPlugin === undefined
                    ? {}
                    : { onRemove: props.onRemoveKernelPlugin })}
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
              </>
            ),
          },
          ...pluginTabs.map((contribution) => ({
            key: contribution.id,
            label: (
              <span className={styles.tabLabel} data-tab={contribution.id}>
                {contribution.mountIcon === undefined ? null : (
                  <PluginMountPoint
                    inline
                    contribution={{ ...contribution, mount: contribution.mountIcon }}
                    services={props.uiServices}
                  />
                )}
                {contribution.label}
              </span>
            ),
            children: (
              <PluginMountPoint
                contribution={contribution}
                input={input}
                services={props.uiServices}
              />
            ),
          })),
        ]}
      />
      <div data-store="false" data-remote-catalog="false" hidden />
    </section>
  );
}
