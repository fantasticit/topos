import { useState } from 'react';
import { ActionButton, CollectionShell, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { useSystemSettings } from '../application/system-context.js';
import { useSystemResource } from '../application/use-system-resource.js';
import type { ExternalDrafts, ShareDraft } from '../model/system-types.js';
import { collectionStatus, type SystemPageProps } from '../model/system-page.js';
import { RemoteScopeDraftDialog, TaskShareDraftDialog } from './ExternalDraftDialogs.js';
import { Notice, ResourceState } from './SystemPrimitives.js';
import styles from './system-settings.module.css';
function LocalConnectionOptions(props: SystemPageProps) {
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
      setError('待发布任务移除未完成。请刷新后重试。');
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
          title="待发布任务"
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
            title: '暂无待发布任务',
            description: '选择已有任务并设置查看范围，服务启用后再发布。',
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
                  移除
                </ActionButton>
              </div>
            </SettingsRow>
          ))}
        </CollectionShell>
      ) : (
        <>
          <SettingsGroup title="本机访问">
            <SettingsRow
              title="模型来源"
              description="仅管理本机配置；启用远程服务后仍需单独授权。"
            >
              <ActionButton onClick={() => props.navigate('model')}>管理模型来源</ActionButton>
            </SettingsRow>
            <SettingsRow title="模型访问范围" description="选择以后允许远程设备访问的模型来源。">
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
        <Notice>部分任务或模型已不可用，请重新核对范围后保存。</Notice>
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

/** 服务就绪前不显示无法操作的授权控件；已有本机配置仍可从高级入口访问。 */
export function ExternalConnectionsCenter(props: SystemPageProps) {
  const [scope, setScope] = useState('owned');
  const [help, setHelp] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const shared = props.tab === 'shared';
  return (
    <div className={styles.page}>
      {shared ? (
        <div role="tablist" aria-label="共享任务范围" className={styles.actions}>
          <ActionButton
            role="tab"
            className={styles.scopeTab ?? ''}
            aria-selected={scope === 'owned'}
            onClick={() => setScope('owned')}
          >
            我发起的
          </ActionButton>
          <ActionButton
            role="tab"
            className={styles.scopeTab ?? ''}
            aria-selected={scope === 'joined'}
            onClick={() => setScope('joined')}
          >
            我加入的
          </ActionButton>
        </div>
      ) : null}
      <SettingsGroup title={shared ? '共享服务未连接' : '远程服务未连接'}>
        <p>
          {shared
            ? '当前版本尚未提供共享服务，暂时无法发布或加入共享任务。现有任务仍可在本机使用。'
            : '当前版本尚未提供远程连接服务，此电脑未开放远程访问。本机任务与模型连接不受影响。'}
        </p>
        <ActionButton onClick={() => setHelp(!help)} aria-expanded={help}>
          了解如何启用
        </ActionButton>
        {help ? (
          <p role="status">
            {shared
              ? '需要可用的共享服务、身份验证和任务访问授权。当前没有可填写的服务连接入口；请等待支持此能力的发行版本。'
              : '需要可用的远程连接服务与设备授权。当前没有可填写的连接入口；请等待支持此能力的发行版本。'}
          </p>
        ) : null}
      </SettingsGroup>
      {!shared || scope === 'owned' ? (
        <div className={styles.advanced}>
          <ActionButton
            emphasis="tool"
            aria-expanded={advanced}
            onClick={() => setAdvanced(!advanced)}
          >
            高级：本机访问范围
          </ActionButton>
          {advanced ? <LocalConnectionOptions {...props} /> : null}
        </div>
      ) : null}
    </div>
  );
}
