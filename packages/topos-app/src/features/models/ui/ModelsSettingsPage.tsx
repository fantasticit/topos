import { contributedChoices } from './ProviderChoices.js';
import { ProviderLogo } from './ProviderLogo.js';
import { EmptyState } from '../../../shared/ui/EmptyState.js';
import { ModelAddDialog } from './model-add-dialog.js';
import { CORE_MODEL_PURPOSE_OPTIONS } from '../model/model-purpose-options.js';
import { useCallback, useState, type ReactNode } from 'react';
import { Dropdown } from 'antd';
import {
  CircleAlert as WarningCircle,
  CircleDashed,
  CircleCheck,
  Settings2,
} from '@topos/ui/icons.js';
import { ActionButton } from '@topos/ui/v6.js';
import type { SettingsPageContext } from '@/shared/lib/settings-page.js';
import type { ListedModelChannel } from '@/platform/host/contracts/model-listings.js';
import { useModelSettingsPort } from '../application/model-settings-context.js';
import { useModelSettings } from '../application/use-model-settings.js';
import { errorMessage, orderedChannels } from '../model/model-management.js';
import { modelSourceOfSection } from '../model/model-source-section.js';
import { ModelCenter } from './ModelCenter.js';
import { ModelExchangeDialog } from './ModelExchangeDialog.js';
import { ModelExportDialog } from './ModelExportDialog.js';
import { ProviderAddDialog, useContributedProviders } from './contributed-providers.js';
import { ContributedProviderDetail } from './ContributedProviderDetail.js';
import styles from './model-management.module.css';

export function ModelsSettingsPage(props: SettingsPageContext) {
  const port = useModelSettingsPort();
  const state = useModelSettings(port.run, props.visible);
  const contributions = useContributedProviders(port.run, props.visible);
  const [initialKind, setInitialKind] = useState<string>();
  /** 统一添加向导：API 服务与本机程序都从这里加，先验证再保存。 */
  const [wizard, setWizard] = useState<{ readonly initialProviderId?: string }>();
  const openContributed = (kind: string) => {
    setWizard(undefined);
    setInitialKind(kind);
    setCreating(true);
  };
  const [connections, setConnections] = useState<Record<string, string>>({});
  const reportConnection = useCallback(
    (id: string, status: string) => setConnections((current) => ({ ...current, [id]: status })),
    [],
  );
  // 插件来源由详情页实时上报；API 来源读宿主持久化的探测结论。
  const connectionOf = (channel: ListedModelChannel): string | undefined =>
    connections[channel.id] ?? channel.connection?.status;
  // 失败块直达某个来源（U01）：分节标识变一次就定位一次，之后用户自己点别的来源不被拽回。
  const target = modelSourceOfSection(props.section);
  const [sourceChoice, setSource] = useState<string | undefined>(target?.sourceKey);
  const [seenSection, setSeenSection] = useState(props.section);
  if (props.section !== seenSection) {
    setSeenSection(props.section);
    if (target !== undefined) {
      setSource(target.sourceKey);
    }
  }
  const [sorting, setSorting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [dialog, setDialog] = useState<'file' | 'link' | 'local' | 'export' | 'share'>();
  const [creating, setCreating] = useState(false);
  const channels = orderedChannels(port.channels, state.settings?.sourceOrder ?? []);
  const source = channels.find((one) => one.id === sourceChoice) ?? channels[0];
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
  const dropSource = (id: string, target: string) => {
    const order = channels.map((one) => one.id);
    const from = order.indexOf(id);
    const to = order.indexOf(target);
    if (from < 0 || to < 0 || from === to) {
      return;
    }
    order.splice(from, 1);
    order.splice(to, 0, id);
    void update({ sourceOrder: order });
  };
  const move = (index: number, direction: number) => {
    setSource(source?.id);
    const order = channels.map((one) => one.id);
    const other = order[index + direction];
    const current = order[index];
    if (other !== undefined && current !== undefined) {
      order[index] = other;
      order[index + direction] = current;
      void update({ sourceOrder: order });
    }
  };
  const management = (
    <div className={styles.sourceFooter}>
      <Dropdown
        trigger={['click']}
        disabled={port.run === undefined}
        menu={{
          items: [
            ...(channels.length ? [{ key: 'add', label: '添加供应商' }] : []),
            { key: 'file', label: '从文件导入' },
            { key: 'local', label: '从本机应用导入' },
            { key: 'link', label: '输入分享链接' },
            { key: 'export', label: '导出配置', disabled: !channels.length },
            { key: 'share', label: '分享配置', disabled: !channels.length },
          ],
          onClick: ({ key }) => {
            if (key === 'add') {
              setWizard({});
            } else {
              setDialog(key as 'file' | 'local' | 'link' | 'export' | 'share');
            }
          },
        }}
      >
        <ActionButton icon={<Settings2 size={14} />} aria-label="管理供应商连接">
          管理连接
        </ActionButton>
      </Dropdown>
    </div>
  );
  return (
    <div className={styles.page} aria-busy={state.loading}>
      {state.error === '' && failure === '' ? null : (
        <div role="alert" className={styles.error}>
          {failure || state.error}
          <ActionButton onClick={() => void state.reload()}>刷新配置</ActionButton>
        </div>
      )}
      <div className={styles.split} data-empty={channels.length === 0}>
        <aside hidden={channels.length === 0} className={styles.sources} aria-label="模型供应商">
          <div className={styles.sourceList}>
            {contributions.detected
              .filter(
                (one) =>
                  !channels.some(
                    (channel) =>
                      channel.provider?.kind === one.kind &&
                      channel.provider.baseUrl === one.baseUrl,
                  ),
              )
              .map((one) => (
                <div key={one.kind} className={styles.muted}>
                  检测到 {one.displayName}
                  <ActionButton
                    emphasis="tool"
                    onClick={() => {
                      setInitialKind(one.kind);
                      setCreating(true);
                    }}
                  >
                    添加
                  </ActionButton>
                </div>
              ))}
            {channels.length > 1 ? (
              <div className={styles.sourceHeading}>
                <span>拖动排序</span>
                <ActionButton
                  emphasis="tool"
                  disabled={busy || state.settings === undefined}
                  aria-pressed={sorting}
                  onClick={() => setSorting(!sorting)}
                >
                  调整顺序
                </ActionButton>
              </div>
            ) : null}

            {channels.map((channel, index) => (
              <div
                key={channel.id}
                draggable={!busy}
                onDragStart={(event) => event.dataTransfer.setData('text/plain', channel.id)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  dropSource(event.dataTransfer.getData('text/plain'), channel.id);
                }}
              >
                <SourceEntry
                  title={channel.displayName}
                  icon={
                    <ProviderLogo
                      id={channel.provider?.kind ?? channel.providerId ?? 'custom'}
                      name={channel.displayName}
                      size={16}
                    />
                  }
                  count={
                    channel.provider?.catalog?.length ??
                    port.models.filter((one) => one.channelId === channel.id).length
                  }
                  status={sourceStatus(channel, connectionOf(channel))}
                  connected={connectionOf(channel) === 'connected'}
                  warning={
                    channel.providerAvailable === false ||
                    (channel.auth === 'bearer' && !channel.apiKeySet)
                  }
                  selected={source?.id === channel.id}
                  onSelect={() => setSource(channel.id)}
                />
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
          </div>
          {management}
        </aside>
        <div className={styles.body}>
          {source === undefined ? (
            <div className={styles.empty}>
              <EmptyState
                title="添加第一个模型"
                description="选择供应商并填写连接信息，即可使用模型。"
                action={
                  <ActionButton
                    emphasis="primary"
                    data-model-add-source="true"
                    disabled={port.run === undefined}
                    onClick={() => setWizard({})}
                  >
                    添加模型来源
                  </ActionButton>
                }
              />
              {management}
            </div>
          ) : (
            <>
              {source.provider !== undefined && port.run !== undefined ? (
                <ContributedProviderDetail
                  key={source.id}
                  onConnection={reportConnection}
                  channel={source}
                  provider={contributions.providers.find(
                    (one) => one.kind === source.provider?.kind,
                  )}
                  models={port.models}
                  settings={state.settings}
                  run={port.run}
                  onPresentation={(patch) => void update(patch)}
                />
              ) : (
                <ModelCenter
                  models={port.models}
                  channels={port.channels}
                  currentModelId={port.currentModelId}
                  onModelAction={port.run}
                  purposeOptions={port.purposeOptions}
                  channelId={source.id}
                  editRequest={target?.edit === true ? props.section : undefined}
                  presentation={state.settings}
                  onPresentation={(patch) => void update(patch)}
                />
              )}
            </>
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
        <ProviderAddDialog
          providers={contributions.providers}
          initialKind={initialKind}
          run={port.run}
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            setSource(id);
          }}
          onApi={(id) => {
            setCreating(false);
            setWizard({ initialProviderId: id });
          }}
        />
      ) : null}
      {wizard !== undefined && port.run !== undefined ? (
        <ModelAddDialog
          channels={port.channels}
          models={port.models}
          currentModelId={port.currentModelId}
          purposeOptions={port.purposeOptions ?? CORE_MODEL_PURPOSE_OPTIONS}
          run={port.run}
          initialProviderId={wizard.initialProviderId}
          contributed={contributedChoices(contributions.providers)}
          onContributed={openContributed}
          onClose={() => setWizard(undefined)}
          onReadFailed={() => undefined}
          onReadSucceeded={() => undefined}
          onSaved={setSource}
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
function SourceEntry(props: {
  title: string;
  icon: ReactNode;
  count?: number;
  status: string;
  warning?: boolean;
  connected?: boolean;
  selected: boolean;
  onSelect(): void;
}) {
  return (
    <button
      className={styles.source}
      type="button"
      aria-pressed={props.selected}
      onClick={props.onSelect}
      title={`${props.title} · ${props.status}`}
    >
      <span className={styles.sourceIcon} aria-hidden="true">
        {props.icon}
      </span>
      <span className={styles.sourceName}>{props.title}</span>
      {props.count === undefined ? null : (
        <span className={styles.sourceCount}>{props.count} 个模型</span>
      )}
      <span className={styles.sourceStatus} role="img" aria-label={props.status}>
        {props.warning ? (
          <WarningCircle size={13} />
        ) : (
          <ConnectionMark connected={props.connected} />
        )}
      </span>
    </button>
  );
}

function sourceStatus(
  channel: import('@/platform/host/contracts/model-listings.js').ListedModelChannel,
  status?: string,
) {
  if (channel.providerAvailable === false) {
    return '来源插件已停用';
  }
  if (status === 'connected') {
    return '已连接';
  }
  if (status === 'failed') {
    return '无法连接';
  }
  if (status === 'checking') {
    return '正在检测连接';
  }
  return channel.auth === 'bearer' && !channel.apiKeySet ? '缺少认证凭据' : '已配置，连接尚未验证';
}

function ConnectionMark({ connected }: { connected?: boolean | undefined }) {
  return connected ? <CircleCheck size={13} /> : <CircleDashed size={13} />;
}
