import { useState } from 'react';
import { ActionButton, CollectionShell, SettingsGroup, SettingsRow, Switch } from '@topos/ui/v6.js';
import { useSystemSettings } from '../application/system-context.js';
import { useSystemResource } from '../application/use-system-resource.js';
import type { ExternalDrafts, ShareDraft } from '../model/system-types.js';
import { collectionStatus, type SystemPageProps } from '../model/system-page.js';
import { RemoteScopeDraftDialog, TaskShareDraftDialog } from './ExternalDraftDialogs.js';
import { Notice, ResourceState } from './SystemPrimitives.js';
import styles from './system-settings.module.css';
export function ExternalConnectionsCenter(props: SystemPageProps) {
  const { port, tasks } = useSystemSettings();
  const state = useSystemResource<ExternalDrafts>('external.drafts.read', {}, props.visible);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ShareDraft>();
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);
  const shared = props.tab === 'shared';
  const titleOf = (one: ShareDraft) =>
    tasks.find((task) => task.workspaceId === one.workspaceId && task.sessionId === one.sessionId)
      ?.title || '未命名或已不可用任务';
  const rows = state.data?.shared.drafts.filter((one) => titleOf(one).includes(query)) ?? [];
  const close = () => {
    setEditing(false);
    props.setDirty(false);
  };
  const remove = async (one: ShareDraft) => {
    if (!port || !state.data) {
      return;
    }
    setRemoving(true);
    setError('');
    try {
      await port.request('external.drafts.task.remove', {
        revision: state.data.shared.revision,
        workspaceId: one.workspaceId,
        sessionId: one.sessionId,
      });
      await state.reload();
    } catch {
      setError('草稿移除未完成。请刷新后重试。');
    } finally {
      setRemoving(false);
    }
  };
  return (
    <div
      className={`${styles.page} ${styles.external}`}
      data-connection-page={shared ? 'shared' : 'remote'}
    >
      <ResourceState {...state} retry={() => void state.reload()} />
      {state.data ? (
        <Notice>
          {shared
            ? '共享服务未连接。可在本机准备共享范围，暂不能发布。'
            : '远程服务未连接。本机访问保持关闭。'}
        </Notice>
      ) : null}
      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
      {shared ? (
        <CollectionShell
          title="本机共享草稿"
          query={query}
          onQuery={setQuery}
          layout="rows"
          status={collectionStatus(
            state.loading,
            state.error,
            state.data?.shared.drafts.length,
            rows.length,
          )}
          empty={{
            title: '暂无共享草稿',
            description: '可从真实任务准备只读范围；保存后仍只留在本机。',
          }}
          error={{ message: state.error, retry: () => void state.reload() }}
          actions={
            <ActionButton
              disabled={!state.data || !tasks.length || removing}
              onClick={() => {
                setDraft(undefined);
                setEditing(true);
              }}
            >
              准备共享范围
            </ActionButton>
          }
        >
          {rows.map((one) => (
            <SettingsRow
              key={`${one.workspaceId}:${one.sessionId}`}
              title={titleOf(one)}
              description={`只读 · 期望${one.validityDays}天 · 尚未共享`}
            >
              <div className={styles.actions}>
                <ActionButton
                  disabled={removing}
                  onClick={() => {
                    setDraft(one);
                    setEditing(true);
                  }}
                >
                  编辑范围
                </ActionButton>
                <ActionButton disabled={removing} onClick={() => void remove(one)}>
                  移除草稿
                </ActionButton>
              </div>
            </SettingsRow>
          ))}
        </CollectionShell>
      ) : (
        <>
          <SettingsGroup title="本机访问">
            <SettingsRow
              title="允许远程访问此电脑"
              description="远程身份和授权服务未连接，当前不可启用。"
            >
              <Switch aria-label="允许远程访问此电脑" checked={false} disabled />
            </SettingsRow>
            <SettingsRow
              title="模型来源"
              description="设备访问不等于共享密钥，来源草稿也不会授予调用权限。"
            >
              <ActionButton onClick={() => props.navigate('model')}>管理模型来源</ActionButton>
            </SettingsRow>
            <SettingsRow title="来源范围草稿" description="只保存当前用户在本机的范围意图。">
              <ActionButton disabled={!state.data} onClick={() => setEditing(true)}>
                编辑本机范围
              </ActionButton>
            </SettingsRow>
          </SettingsGroup>
          <SettingsGroup title="可信设备">
            <p className={styles.emptyNotice}>暂无可信设备。服务连接后可管理设备授权。</p>
          </SettingsGroup>
        </>
      )}
      {state.data?.issues.length || state.data?.invalidSourceKeys.length ? (
        <Notice>部分草稿引用已不可用，请重新核对范围后保存。</Notice>
      ) : null}
      {editing && state.data && shared ? (
        <TaskShareDraftDialog
          active={props.visible}
          data={state.data}
          draft={draft}
          onClose={close}
          saved={state.reload}
          dirty={props.setDirty}
        />
      ) : null}
      {editing && state.data && !shared ? (
        <RemoteScopeDraftDialog
          active={props.visible}
          data={state.data}
          onClose={close}
          saved={state.reload}
          dirty={props.setDirty}
        />
      ) : null}
    </div>
  );
}
