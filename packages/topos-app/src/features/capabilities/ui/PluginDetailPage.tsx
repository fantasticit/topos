import { PluginDeclarations } from './PluginDeclarations.js';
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
        <ActionButton onClick={() => void resource.refresh()}>重新读取</ActionButton>
      </div>
    );
  }
  const detail = resource.value;
  return (
    <article className={styles.detail} data-plugin-detail={detail.id}>
      <header className={styles.identity}>
        <span className={styles.symbol} aria-hidden="true">
          <PuzzlePiece size={32} />
        </span>
        <div>
          <h1>{detail.title}</h1>
          <p>{detail.description}</p>
          {props.onConfigure === undefined ? null : (
            <ActionButton onClick={props.onConfigure}>设置</ActionButton>
          )}
        </div>
      </header>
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
        <div>
          <dt>权限</dt>
          <dd>授权详情暂不可用</dd>
        </div>
      </dl>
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
        <p role="status">当前仅能查看清单声明，无法读取完整授权详情。安装不会自动批准运行权限。</p>
      ) : null}
      {tab === 'introduction' ? (
        <>
          <PluginDeclarations value={detail.contributions} />
          <SettingsGroup title="依赖与内容摘要">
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
            <SettingsRow title="内容摘要">
              <code className={styles.digest}>{detail.digest}</code>
            </SettingsRow>
          </SettingsGroup>
        </>
      ) : null}
    </article>
  );
}
