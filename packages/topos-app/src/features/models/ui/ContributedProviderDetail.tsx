import { ProviderLogo } from './ProviderLogo.js';
import { useCallback, useEffect, useState } from 'react';
import { Dropdown } from 'antd';
import { MoreHorizontal, Plus } from 'lucide-react';
import { ActionButton, EditorDialog, TextField, Switch } from '@topos/ui/v6.js';
import type { ListedModel, ListedModelChannel } from '@/platform/host/contracts/model-listings.js';
import { errorMessage, type ModelAction, type ModelSettings } from '../model/model-management.js';
import { ModelRemovalDialog } from './ModelRemovalDialog.js';
import { ProviderPullDialog } from './ProviderPullDialog.js';
import type { ContributedProvider } from '../model/contributed-provider.js';
import styles from './model-management.module.css';
import sourceStyles from './model-source-detail.module.css';
export function ContributedProviderDetail(props: {
  channel: ListedModelChannel;
  models: readonly ListedModel[];
  provider?: ContributedProvider | undefined;
  settings?: ModelSettings | undefined;
  run: ModelAction;
  onConnection(id: string, status: string): void;
  onPresentation(patch: Record<string, unknown>): void;
}) {
  const { channel, run, onConnection } = props;
  const [status, setStatus] = useState<'checking' | 'connected' | 'failed'>('checking');
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState<'edit' | 'remove' | 'pull'>();
  const [baseUrl, setBaseUrl] = useState(channel.provider?.baseUrl ?? channel.baseUrl);
  const [busy, setBusy] = useState(false);
  const unavailable = channel.providerAvailable === false;
  useEffect(() => {
    onConnection(channel.id, unavailable ? 'unavailable' : status);
  }, [channel.id, unavailable, status, onConnection]);
  const refresh = useCallback(async () => {
    setBusy(true);
    setError('');
    setStatus('checking');
    try {
      await run('model.provider.refresh', { channelId: channel.id });
      setStatus('connected');
    } catch (cause) {
      setError(errorMessage(cause));
      setStatus('failed');
    } finally {
      setBusy(false);
    }
  }, [run, channel.id]);
  useEffect(() => {
    if (!unavailable) {
      void refresh();
    }
  }, [refresh, unavailable]);
  const completed = useCallback(() => setStatus('connected'), []);
  const models = props.models.filter(
    (one) =>
      one.channelId === channel.id &&
      (channel.provider?.catalog === undefined ||
        channel.provider.catalog.some((installed) => installed.id === one.remoteModelId)),
  );
  const unresolved =
    channel.provider?.catalog?.filter(
      (one) => !models.some((model) => model.remoteModelId === one.id),
    ) ?? [];
  return (
    <div>
      <header className={sourceStyles.sourceDetail}>
        <span className={sourceStyles.sourceDetailIcon}>
          <ProviderLogo
            id={channel.provider?.kind ?? channel.providerId ?? 'custom'}
            name={channel.displayName}
          />
        </span>
        <div className={sourceStyles.sourceDetailCopy}>
          <h2>{channel.displayName}</h2>
          <p>{channel.provider?.baseUrl ?? channel.baseUrl}</p>
          <p role="status">
            {unavailable
              ? '来源插件已停用'
              : { checking: '正在检测连接…', connected: '已连接', failed: '无法连接' }[status]}
          </p>
        </div>
        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              {
                key: 'edit',
                label: '修改地址',
                disabled: unavailable || busy,
                onClick: () => setDialog('edit'),
              },
              {
                key: 'refresh',
                label: '重新检测',
                disabled: unavailable || busy,
                onClick: () => void refresh(),
              },
              { type: 'divider' },
              {
                key: 'remove',
                label: '移除供应商',
                danger: true,
                onClick: () => setDialog('remove'),
              },
            ],
          }}
        >
          <ActionButton
            emphasis="icon"
            aria-label="供应商操作"
            icon={<MoreHorizontal size={18} strokeWidth={1.5} />}
          />
        </Dropdown>
      </header>
      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
      <div className={styles.toolbar}>
        <h3>模型</h3>
        {props.provider?.controls.pullModel ? (
          <ActionButton
            disabled={unavailable || busy}
            icon={<Plus size={14} />}
            onClick={() => setDialog('pull')}
          >
            获取模型
          </ActionButton>
        ) : null}
      </div>
      {unresolved.map((one) => (
        <div key={one.id} className={sourceStyles.modelRow}>
          <span>{one.displayName ?? one.id}</span>
          <span>用途尚未确认，请更新服务后重新检测。</span>
        </div>
      ))}
      {models.length === 0 && unresolved.length === 0 ? (
        <p className={styles.muted}>尚未安装模型。请选择“获取模型”添加。</p>
      ) : (
        models.map((model) => (
          <div key={model.id} className={sourceStyles.modelRow}>
            <span>{model.displayName}</span>
            <Switch
              aria-label={`在模型选择器中显示 ${model.displayName}`}
              checked={!props.settings?.hiddenProfileIds.includes(model.id)}
              disabled={unavailable || props.settings === undefined}
              onChange={(enabled) => {
                const hidden = new Set(props.settings?.hiddenProfileIds ?? []);
                if (enabled) {
                  hidden.delete(model.id);
                } else {
                  hidden.add(model.id);
                }
                props.onPresentation({ hiddenProfileIds: [...hidden] });
              }}
            />
          </div>
        ))
      )}
      {dialog === 'edit' ? (
        <EditorDialog
          open
          title="修改供应商地址"
          submitLabel="保存并检测"
          onClose={() => setDialog(undefined)}
          onSubmit={async () => {
            try {
              await run('model.provider.update', { channelId: channel.id, baseUrl });
              setStatus('connected');
            } catch (cause) {
              setError(errorMessage(cause));
              throw cause;
            }
          }}
        >
          <TextField
            label="服务地址"
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
          />
        </EditorDialog>
      ) : null}
      {dialog === 'remove' ? (
        <ModelRemovalDialog
          target={{
            kind: 'channel',
            id: channel.id,
            name: channel.displayName,
            references: [...new Set(models.flatMap((one) => one.references))],
          }}
          run={run}
          onClose={() => setDialog(undefined)}
          onRemoved={() => setDialog(undefined)}
        />
      ) : null}
      {dialog === 'pull' ? (
        <ProviderPullDialog
          channelId={channel.id}
          run={run}
          onClose={() => setDialog(undefined)}
          onCompleted={completed}
        />
      ) : null}
    </div>
  );
}
