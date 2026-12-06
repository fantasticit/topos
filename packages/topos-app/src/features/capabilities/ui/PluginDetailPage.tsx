import { PluginDeclarations } from './PluginDeclarations.js';
import { PluginConnection } from './PluginConnection.js';
import { PluginDetailActions } from './PluginDetailActions.js';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { PluginCatalogIcon } from './PluginCatalogIcon.js';
import type { PluginCatalogRow } from '../model/plugin-catalog.js';
import { PluginInstallDialog } from './PluginInstallDialog.js';
import type { PluginPackageAction } from '@/features/capabilities/model/plugin-management.js';
import { Puzzle as PuzzlePiece } from '@topos/ui/icons.js';
import { ActionButton, ChoiceStrip, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { useCallback, useState, type ReactNode } from 'react';
import { usePluginResource } from '@/features/capabilities/application/use-plugin-resource.js';
import type {
  PluginDetail,
  PluginManagementBridge,
} from '@/features/capabilities/model/plugin-management.js';
import styles from './plugin-management.module.css';

export function PluginDetailPage(props: {
  readonly pluginId: string;
  readonly catalogRow?: PluginCatalogRow | undefined;
  readonly capabilities?: readonly CapabilityRow[];
  readonly onSetEnabled?: ((id: string, enabled: boolean) => Promise<void>) | undefined;
  readonly dependencyConfigurations?: readonly {
    readonly id: string;
    readonly title: string;
    readonly description?: string | undefined;
    readonly open: () => void;
  }[];
  readonly statusDetails?: ReactNode;
  readonly bridge: PluginManagementBridge | undefined;
  readonly onConfigure: (() => void) | undefined;
}) {
  const load = useCallback(
    async () =>
      (await props.bridge!.call('plugin.details', { pluginId: props.pluginId })) as PluginDetail,
    [props.bridge, props.pluginId],
  );
  const resource = usePluginResource(props.bridge === undefined ? undefined : load);
  const [action, setAction] = useState<PluginPackageAction>();
  const [tab, setTab] = useState('introduction');
  if (resource.status === 'loading') {
    return <p role="status">正在读取插件详情…</p>;
  }
  if (resource.value === undefined) {
    return (
      <div role="alert">
        <p>暂时无法读取插件详情。</p>
        <ActionButton onClick={() => void resource.refresh()}>刷新状态</ActionButton>
      </div>
    );
  }
  const detail = resource.value;
  const active =
    props.capabilities?.find((entry) => entry.packageName === detail.id)?.enabled ??
    ['active', 'degraded'].includes(detail.state);
  return (
    <article className={styles.detail} data-plugin-detail={detail.id}>
      <header className={styles.identity}>
        <span aria-hidden="true">
          {props.catalogRow ? (
            <PluginCatalogIcon row={props.catalogRow} size={40} />
          ) : (
            <PuzzlePiece size={32} />
          )}
        </span>
        <div>
          <h1>{detail.title}</h1>
          <p className={styles.summary} title={detail.description}>
            {detail.description}
          </p>
        </div>
        {!detail.connection || detail.connection.kind === 'none' || !active ? (
          <PluginDetailActions
            pluginId={detail.id}
            state={detail.state}
            capabilities={props.capabilities ?? []}
            onConfigure={props.onConfigure}
            onSetEnabled={props.onSetEnabled}
          />
        ) : null}
      </header>
      {detail.connection && detail.connection.kind !== 'none' && active ? (
        <PluginConnection
          key={detail.id}
          pluginId={detail.id}
          title={detail.title}
          connection={detail.connection}
          bridge={props.bridge}
          configurations={[
            ...(props.onConfigure
              ? [{ id: detail.id, title: '连接设置', open: props.onConfigure }]
              : []),
            ...(props.dependencyConfigurations ?? []),
          ]}
        />
      ) : null}
      {props.statusDetails}
      <ChoiceStrip
        label="插件详情"
        kind="tabs"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'introduction', label: '介绍' },
          { id: 'updates', label: '更新' },
          { id: 'permissions', label: '权限' },
          { id: 'details', label: '详细信息' },
        ]}
      />
      {tab === 'updates' ? (
        <>
          <p role="status">在线更新未连接。可检查本机发行包，维护期间会重新核对依赖与运行状态。</p>
          {detail.source === 'local' ? (
            <div className={styles.actions}>
              <ActionButton onClick={() => setAction('upgrade')}>从本机包更新</ActionButton>
              <ActionButton onClick={() => setAction('uninstall')}>卸载插件</ActionButton>
            </div>
          ) : (
            <p>随应用提供的内容请通过应用更新维护。</p>
          )}
        </>
      ) : null}
      {action && props.bridge ? (
        <PluginInstallDialog
          bridge={props.bridge}
          action={action}
          target={action === 'uninstall' ? detail.id : undefined}
          onClose={() => setAction(undefined)}
          onChanged={() => void resource.refresh()}
        />
      ) : null}
      {tab === 'permissions' ? (
        <>
          <p role="status">
            当前仅能查看清单声明，无法读取完整授权详情。安装不会自动批准运行权限。
          </p>
          <PluginDeclarations value={detail.contributions} />
        </>
      ) : null}
      {tab === 'introduction' ? (
        <>
          {(props.dependencyConfigurations ?? []).length > 0 ? (
            <div className={styles.relatedSettings}>
              <p>相关能力的连接配置如下；可选能力不影响此连接的基本使用。</p>
              <div className={styles.actions}>
                {props.dependencyConfigurations?.map((entry) => (
                  <SettingsRow
                    key={entry.id}
                    title={entry.title}
                    description={[
                      detail.dependencies.find((dependency) => dependency.id === entry.id)?.required
                        ? '必需'
                        : '可选',
                      entry.description,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  >
                    <ActionButton onClick={entry.open}>设置</ActionButton>
                  </SettingsRow>
                ))}
              </div>
            </div>
          ) : null}
        </>
      ) : null}
      {tab === 'details' ? (
        <>
          <dl className={styles.facts}>
            <div>
              <dt>来源</dt>
              <dd>{detail.source === 'bundled' ? '随应用提供' : '本地安装'}</dd>
            </div>
            <div>
              <dt>安装范围</dt>
              <dd>当前数据目录的全部工作区</dd>
            </div>
            <div>
              <dt>版本</dt>
              <dd>{detail.version}</dd>
            </div>
          </dl>
          <SettingsGroup title="依赖与文件校验">
            {detail.dependencies.length === 0 ? (
              <SettingsRow title="未声明插件依赖">{null}</SettingsRow>
            ) : (
              detail.dependencies.map((dependency) => (
                <SettingsRow
                  key={dependency.id}
                  title={dependency.title ?? '尚未装配的依赖'}
                  description={`${dependency.required ? '必需' : '可选'} · ${dependency.range}`}
                >
                  {null}
                </SettingsRow>
              ))
            )}
            <SettingsRow title="文件校验值" description="用于核对安装内容是否一致。">
              <code className={styles.digest}>{detail.digest}</code>
            </SettingsRow>
          </SettingsGroup>
        </>
      ) : null}
    </article>
  );
}
