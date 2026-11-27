import { useEffect, useState } from 'react';
import { ActionButton, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import type { SettingsPageContext } from '@/app/composition/settings-registry.js';
import { useModelSettingsPort } from '../application/model-settings-context.js';
import { useModelSettings } from '../application/use-model-settings.js';
import {
  errorMessage,
  orderedChannels,
  objectOf,
  type ModelAction,
} from '../model/model-management.js';
import { ModelCenter } from './ModelCenter.js';
import { ModelExchangeDialog } from './ModelExchangeDialog.js';
import { ModelExportDialog } from './ModelExportDialog.js';
import { ProviderEditor } from './provider-editor.js';
import styles from './model-management.module.css';

type SourceChoice = { kind: 'all' } | { kind: 'managed' } | { kind: 'channel'; id: string };

export function ModelsSettingsPage(props: SettingsPageContext) {
  const port = useModelSettingsPort();
  const state = useModelSettings(port.run, props.visible);
  const [sourceChoice, setSource] = useState<SourceChoice>();
  const [sorting, setSorting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [dialog, setDialog] = useState<'file' | 'link' | 'local' | 'export' | 'share'>();
  const [creating, setCreating] = useState(false);
  const channels = orderedChannels(port.channels, state.settings?.sourceOrder ?? []);
  const fallback: SourceChoice =
    channels[0] === undefined ? { kind: 'all' } : { kind: 'channel', id: channels[0].id };
  let source = sourceChoice ?? fallback;
  if (
    source.kind === 'channel' &&
    !channels.some((one) => source.kind === 'channel' && one.id === source.id)
  ) {
    source = fallback;
  }
  const update = async (patch: Record<string, unknown>) => {
    if (busy) {
      return;
    }
    setBusy(true);
    setFailure('');
    try {
      await state.update(patch);
    } catch (cause) {
      setFailure(errorMessage(cause));
      await state.reload();
    } finally {
      setBusy(false);
    }
  };
  const move = (index: number, direction: number) => {
    setSource(source);
    const order = channels.map((one) => one.id);
    const other = order[index + direction];
    const current = order[index];
    if (other !== undefined && current !== undefined) {
      order[index] = other;
      order[index + direction] = current;
      void update({ sourceOrder: order });
    }
  };
  return (
    <div className={styles.page} aria-busy={state.loading}>
      <div className={styles.toolbar}>
        <ActionButton
          emphasis="primary"
          disabled={port.run === undefined}
          onClick={() => setCreating(true)}
        >
          添加来源
        </ActionButton>
        {(['file', 'link', 'local', 'export', 'share'] as const).map((kind) => (
          <ActionButton
            key={kind}
            disabled={port.run === undefined}
            onClick={() => setDialog(kind)}
          >
            {
              {
                file: '从文件导入',
                link: '输入分享链接',
                local: '从本机应用导入',
                export: '导出配置',
                share: '分享配置',
              }[kind]
            }
          </ActionButton>
        ))}
      </div>
      {state.error === '' && failure === '' ? null : (
        <div role="alert" className={styles.error}>
          {failure || state.error}
          <ActionButton onClick={() => void state.reload()}>刷新配置</ActionButton>
        </div>
      )}
      <div className={styles.split}>
        <aside className={styles.sources} aria-label="模型来源">
          <div className={styles.row}>
            <strong>来源顺序</strong>
            <ActionButton
              emphasis="tool"
              disabled={state.settings === undefined}
              onClick={() => setSorting(!sorting)}
            >
              {sorting ? '完成排序' : '排序'}
            </ActionButton>
          </div>
          <button
            className={styles.source}
            type="button"
            aria-pressed={source.kind === 'all'}
            onClick={() => setSource({ kind: 'all' })}
          >
            全部来源<span className={styles.muted}>{port.models.length} 个模型</span>
          </button>
          {channels.map((channel, index) => (
            <div key={channel.id}>
              <button
                className={styles.source}
                type="button"
                aria-pressed={source.kind === 'channel' && source.id === channel.id}
                onClick={() => setSource({ kind: 'channel', id: channel.id })}
              >
                {channel.displayName}
                <span className={styles.muted}>
                  {port.models.filter((one) => one.channelId === channel.id).length} 个模型 ·{' '}
                  {channel.auth === 'bearer' && !channel.apiKeySet
                    ? '缺少认证凭据'
                    : '已配置 · 尚未测试连接'}
                </span>
              </button>
              {sorting ? (
                <div className={styles.toolbar}>
                  <ActionButton
                    aria-label={`上移${channel.displayName}`}
                    disabled={busy || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    上移
                  </ActionButton>
                  <ActionButton
                    aria-label={`下移${channel.displayName}`}
                    disabled={busy || index === channels.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    下移
                  </ActionButton>
                </div>
              ) : null}
            </div>
          ))}
          <button
            className={styles.source}
            type="button"
            aria-pressed={source.kind === 'managed'}
            onClick={() => setSource({ kind: 'managed' })}
          >
            托管来源<span className={styles.muted}>未连接</span>
          </button>
        </aside>
        <div className={styles.body}>
          {source.kind === 'managed' ? (
            <ManagedSourceUnavailable run={port.run} />
          ) : (
            <ModelCenter
              models={port.models}
              channels={port.channels}
              currentModelId={port.currentModelId}
              onModelAction={port.run}
              purposeOptions={port.purposeOptions}
              channelId={source.kind === 'channel' ? source.id : undefined}
              presentation={state.settings}
              onPresentation={(patch) => void update(patch)}
            />
          )}
        </div>
      </div>
      {(dialog === 'export' || dialog === 'share') && port.run !== undefined ? (
        <ModelExportDialog
          channels={port.channels}
          models={port.models}
          run={port.run}
          link={dialog === 'share'}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
      {creating && port.run !== undefined ? (
        <ProviderEditor
          channels={port.channels}
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            setSource({ kind: 'channel', id });
          }}
          onSave={(draft) => port.run!('model.channel.upsert', draft)}
        />
      ) : null}
      {(dialog === 'file' || dialog === 'link' || dialog === 'local') && port.run !== undefined ? (
        <ModelExchangeDialog
          kind={dialog}
          run={port.run}
          onClose={() => setDialog(undefined)}
          onImported={() => void state.reload()}
        />
      ) : null}
    </div>
  );
}
function ManagedSourceUnavailable({ run }: { run: ModelAction | undefined }) {
  const [state, setState] = useState<'loading' | 'unavailable' | 'error'>('loading');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let live = true;
    setState('loading');
    void (run?.('model.managed.status', {}) ?? Promise.reject())
      .then((raw) => {
        if (objectOf(raw).status !== 'not-connected') {
          throw new Error('status');
        }
        if (live) {
          setState('unavailable');
        }
      })
      .catch(() => {
        if (live) {
          setState('error');
        }
      });
    return () => {
      live = false;
    };
  }, [run, revision]);
  return (
    <SettingsGroup
      title="托管来源"
      description="当前未连接托管服务，不提供远程授权、共享或配额数据。"
    >
      {state === 'error' ? (
        <div role="alert">
          托管能力状态无法读取。
          <ActionButton onClick={() => setRevision((one) => one + 1)}>重试</ActionButton>
        </div>
      ) : null}
      <SettingsRow
        title={state === 'loading' ? '正在读取状态' : '未连接'}
        description="您仍可添加自己的 API 来源，管理本机模型配置。"
      >
        {null}
      </SettingsRow>
      <SettingsRow title="允许远程调用" description="当前没有可用的远程服务。">
        {null}
      </SettingsRow>
      <SettingsRow title="模型" description="暂无可用托管模型。">
        {null}
      </SettingsRow>
    </SettingsGroup>
  );
}
