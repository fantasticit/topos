import { AuxiliaryModelsPage } from './AuxiliaryModelsPage.js';
import { ModelFavoritesSection } from './ModelFavoritesSection.js';
import { useEffect, useState, type ReactNode } from 'react';
import { Dropdown } from 'antd';
import {
  ChevronDown as CaretDown,
  Plus,
  FileUp as FileArrowUp,
  Monitor as Desktop,
  PlugZap as PlugsConnected,
  CircleAlert as WarningCircle,
  CircleDashed,
} from '@topos/ui/icons.js';
import { ActionButton } from '@topos/ui/v6.js';
import type { SettingsPageContext } from '@/shared/lib/settings-page.js';
import { useModelSettingsPort } from '../application/model-settings-context.js';
import { useModelSettings } from '../application/use-model-settings.js';
import { errorMessage, orderedChannels } from '../model/model-management.js';
import { ModelCenter } from './ModelCenter.js';
import { ModelExchangeDialog } from './ModelExchangeDialog.js';
import { ModelExportDialog } from './ModelExportDialog.js';
import { ProviderEditor } from './provider-editor.js';
import styles from './model-management.module.css';

export function ModelsSettingsPage(props: SettingsPageContext) {
  const port = useModelSettingsPort();
  const state = useModelSettings(port.run, props.visible);
  const [sourceChoice, setSource] = useState<string>();
  const [preference, setPreference] = useState<'auxiliary' | 'favorites'>();
  useEffect(() => {
    if (props.section === 'auxiliary') {
      setPreference('auxiliary');
    }
  }, [props.section]);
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
  return (
    <div className={styles.page} aria-busy={state.loading}>
      {state.error === '' && failure === '' ? null : (
        <div role="alert" className={styles.error}>
          {failure || state.error}
          <ActionButton onClick={() => void state.reload()}>刷新配置</ActionButton>
        </div>
      )}
      <div className={styles.split}>
        <aside className={styles.sources} aria-label="模型供应商">
          <div className={styles.sourceList}>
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
            {channels.length === 0 ? (
              <p className={styles.muted}>添加供应商以配置模型连接。</p>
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
                  icon={<PlugsConnected size={16} />}
                  count={port.models.filter((one) => one.channelId === channel.id).length}
                  status={
                    channel.auth === 'bearer' && !channel.apiKeySet
                      ? '缺少认证凭据'
                      : '已配置，连接尚未验证'
                  }
                  warning={channel.auth === 'bearer' && !channel.apiKeySet}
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
          <div className={styles.sourceFooter}>
            <ActionButton
              icon={<Plus size={14} aria-hidden="true" />}
              disabled={port.run === undefined}
              onClick={() => setCreating(true)}
            >
              添加供应商
            </ActionButton>
            <ActionButton
              icon={<FileArrowUp size={14} aria-hidden="true" />}
              disabled={port.run === undefined}
              onClick={() => setDialog('file')}
            >
              从文件导入
            </ActionButton>
            <ActionButton
              icon={<Desktop size={14} aria-hidden="true" />}
              disabled={port.run === undefined}
              onClick={() => setDialog('local')}
            >
              从本机应用导入
            </ActionButton>
            <Dropdown
              trigger={['click']}
              disabled={port.run === undefined}
              menu={{
                items: [
                  { key: 'link', label: '输入分享链接' },
                  { key: 'export', label: '导出配置' },
                  { key: 'share', label: '分享配置' },
                ],
                onClick: ({ key }) => setDialog(key as 'link' | 'export' | 'share'),
              }}
            >
              <ActionButton>
                管理配置 <CaretDown size={14} />
              </ActionButton>
            </Dropdown>
          </div>
        </aside>
        <div className={styles.body}>
          {source === undefined ? (
            <div className={styles.empty}>
              <p>尚未添加供应商</p>
              <ActionButton disabled={port.run === undefined} onClick={() => setCreating(true)}>
                添加供应商
              </ActionButton>
            </div>
          ) : (
            <ModelCenter
              models={port.models}
              channels={port.channels}
              currentModelId={port.currentModelId}
              onModelAction={port.run}
              purposeOptions={port.purposeOptions}
              channelId={source.id}
              presentation={state.settings}
              onPresentation={(patch) => void update(patch)}
            />
          )}
        </div>
      </div>
      <section aria-label="模型偏好" className={styles.preferences}>
        <div className={styles.toolbar}>
          <ActionButton
            aria-pressed={preference === 'auxiliary'}
            onClick={() => setPreference('auxiliary')}
          >
            辅助模型
          </ActionButton>
          <ActionButton
            aria-pressed={preference === 'favorites'}
            onClick={() => setPreference('favorites')}
          >
            收藏模型
          </ActionButton>
        </div>
        {preference === 'auxiliary' ? (
          <section data-settings-section="auxiliary" tabIndex={-1}>
            <AuxiliaryModelsPage {...props} />
          </section>
        ) : null}
        {preference === 'favorites' ? <ModelFavoritesSection /> : null}
      </section>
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
            setSource(id);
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
function SourceEntry(props: {
  title: string;
  icon: ReactNode;
  count?: number;
  status: string;
  warning?: boolean;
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
        {props.warning ? <WarningCircle size={13} /> : <CircleDashed size={13} />}
      </span>
    </button>
  );
}
