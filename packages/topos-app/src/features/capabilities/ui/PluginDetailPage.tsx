import { PuzzlePiece } from '@phosphor-icons/react';
import { ActionButton, ChoiceStrip, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { useCallback, useState } from 'react';
import { usePluginResource } from '@/features/capabilities/application/use-plugin-resource.js';
import type {
  PluginDetail,
  PluginManagementBridge,
  PluginDeclarationSummary,
} from '@/features/capabilities/model/plugin-management.js';
import styles from './plugin-management.module.css';

export function PluginDeclarations({ value }: { readonly value: PluginDeclarationSummary }) {
  return (
    <SettingsGroup title="声明的能力" description="清单声明不代表已授予运行或资源访问权限。">
      <SettingsRow title="工具与操作">
        <span>
          {value.tools} 项工具 · {value.controls} 项操作
        </span>
      </SettingsRow>
      {value.surfaces.map((surface, index) => (
        <SettingsRow key={`${surface.slot}-${index}`} title={surface.title}>
          {null}
        </SettingsRow>
      ))}
    </SettingsGroup>
  );
}
export function PluginDetailPage(props: {
  readonly pluginId: string;
  readonly bridge: PluginManagementBridge | undefined;
  readonly onConfigure: (() => void) | undefined;
}) {
  const load = useCallback(
    async () =>
      (await props.bridge!.call('plugin.details', { pluginId: props.pluginId })) as PluginDetail,
    [props.bridge, props.pluginId],
  );
  const resource = usePluginResource(props.bridge === undefined ? undefined : load);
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
      {tab === 'updates' ? <p role="status">更新服务尚未连接，暂无可用的版本历史。</p> : null}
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
