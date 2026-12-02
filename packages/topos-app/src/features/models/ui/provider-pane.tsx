import { RefreshIcon } from '@topos/ui/shared/ui/RefreshIcon.js';
import { Alert, Dropdown } from 'antd';
import { Button, Switch } from '@topos/ui/controls.js';
import {
  RefreshCw as ArrowsClockwise,
  Ellipsis as DotsThree,
  CircleAlert as WarningCircle,
} from '@topos/ui/icons.js';
import { useEffect, useState } from 'react';

import {
  type ListedModel,
  type ListedModelChannel,
  type ModelKnowledgeStatus,
} from '@/platform/host/contracts/model-listings.js';
import { EmptyState } from '../../../shared/ui/EmptyState.js';
import { libraryEndpointLabel } from '../model/model-library.js';
import type { ModelAction } from './model-profile-update.js';
import styles from './model-center.module.css';

/** 本次打开以来的读取结果。只留在界面状态里：配置文件不记这件事。 */
export interface ChannelReadRecord {
  readonly at: Date;
  readonly error?: string | undefined;
}

function keyStatus(channel: ListedModelChannel): string {
  if (channel.protocol === 'local-client') {
    return '本机客户端';
  }
  if (channel.auth === 'none') {
    return '无需密钥';
  }
  return channel.apiKeySet ? '已配置密钥' : '未配置密钥';
}

function timeOf(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function readStatus(record: ChannelReadRecord | undefined): string {
  if (record === undefined) {
    return '';
  }
  return record.error === undefined ? `今天 ${timeOf(record.at)} 已读取` : '读取失败';
}

export function ProviderPane(props: {
  channels: readonly ListedModelChannel[];
  models: readonly ListedModel[];
  reads: Readonly<Record<string, ChannelReadRecord>>;
  disabled: boolean;
  run: ModelAction;
  onAddModels: (channel: ListedModelChannel) => void;
  onEdit: (channel: ListedModelChannel) => void;
  onRemove: (channel: ListedModelChannel) => void;
}) {
  const failed = props.channels.find((channel) => props.reads[channel.id]?.error !== undefined);
  return (
    <div className={styles.providerPane}>
      {failed === undefined ? null : (
        <Alert
          type="error"
          showIcon
          className={styles.notice ?? ''}
          data-model-read-failure={failed.id}
          title={`无法读取 ${failed.displayName} 的模型列表：${props.reads[failed.id]?.error ?? ''}`}
          description="已添加的模型不受影响。请更新此提供商的连接后重新读取。"
          action={
            <Button size="small" onClick={() => props.onEdit(failed)}>
              修改连接
            </Button>
          }
        />
      )}
      {props.channels.length === 0 ? (
        <EmptyState
          compact
          title="还没有连接提供商"
          description="点击「添加模型」选择提供商并填写 API 密钥。"
        />
      ) : (
        <div className={styles.table}>
          {props.channels.map((channel) => (
            <ProviderRow
              key={channel.id}
              channel={channel}
              count={props.models.filter((model) => model.channelId === channel.id).length}
              record={props.reads[channel.id]}
              disabled={props.disabled}
              onAddModels={props.onAddModels}
              onEdit={props.onEdit}
              onRemove={props.onRemove}
            />
          ))}
        </div>
      )}
      <KnowledgeSection run={props.run} disabled={props.disabled} />
    </div>
  );
}

function ProviderRow(props: {
  channel: ListedModelChannel;
  count: number;
  record: ChannelReadRecord | undefined;
  disabled: boolean;
  onAddModels: (channel: ListedModelChannel) => void;
  onEdit: (channel: ListedModelChannel) => void;
  onRemove: (channel: ListedModelChannel) => void;
}) {
  const { channel } = props;
  const keyMissing = channel.auth === 'bearer' && !channel.apiKeySet;
  const handlers: Readonly<Record<string, () => void>> = {
    add: () => props.onAddModels(channel),
    edit: () => props.onEdit(channel),
    remove: () => props.onRemove(channel),
  };
  return (
    <article className={styles.providerRow} data-model-channel={channel.id}>
      <div className={styles.rowName}>
        <div className={styles.rowLinkText}>{channel.displayName}</div>
        {channel.protocol === 'local-client' ? null : (
          <div className={styles.rowSub} title={channel.baseUrl}>
            <span className={styles.mono}>{libraryEndpointLabel(channel.baseUrl)}</span>
          </div>
        )}
      </div>
      <span className={styles.factDim}>{props.count} 个模型</span>
      <span className={keyMissing ? styles.warnText : styles.factDim} data-model-key-status="true">
        {keyMissing ? <WarningCircle size={13} aria-hidden="true" /> : null} {keyStatus(channel)}
      </span>
      <span className={styles.factDim}>{readStatus(props.record)}</span>
      <Dropdown
        trigger={['click']}
        placement="bottomRight"
        disabled={props.disabled}
        menu={{
          onClick: ({ key }) => handlers[key]?.(),
          items: [
            { key: 'add', label: '添加模型' },
            ...(channel.protocol === 'local-client' ? [] : [{ key: 'edit', label: '修改连接' }]),
            { type: 'divider' },
            { key: 'remove', label: '删除提供商', danger: true },
          ],
        }}
      >
        <Button
          type="text"
          size="small"
          className={styles.rowMore ?? ''}
          aria-label={`${channel.displayName} 的更多操作`}
          data-model-channel-more={channel.id}
          icon={<DotsThree size={16} aria-hidden="true" />}
        />
      </Dropdown>
    </article>
  );
}

function asStatus(raw: unknown): ModelKnowledgeStatus | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const value = raw as { version?: unknown; updatedAt?: unknown; autoUpdate?: unknown };
  return typeof value.version === 'string'
    ? {
        version: value.version,
        ...(typeof value.updatedAt === 'string' ? { updatedAt: value.updatedAt } : {}),
        autoUpdate: value.autoUpdate !== false,
      }
    : undefined;
}

function updatedLabel(status: ModelKnowledgeStatus): string {
  return status.updatedAt === undefined
    ? `当前版本 ${status.version}`
    : `当前版本 ${status.version}，上次更新 ${status.updatedAt.slice(0, 10)}`;
}

interface KnowledgeFailure {
  readonly title: string;
  readonly description?: string | undefined;
}

/** 这个错误码的消息宿主已写成完整三段，不再追加「检查网络」，那在这里不是下一步。 */
function knowledgeFailureOf(cause: unknown): KnowledgeFailure {
  const message = cause instanceof Error ? cause.message : String(cause);
  const code = (cause as { data?: { code?: unknown } } | null)?.data?.code;
  return code === 'MODEL_CATALOG_UPDATE_UNAVAILABLE'
    ? { title: message }
    : {
        title: `无法更新模型资料：${message}`,
        description: '现有资料继续可用。请检查网络后重试。',
      };
}

function KnowledgeSection(props: { run: ModelAction; disabled: boolean }) {
  const { run } = props;
  const [status, setStatus] = useState<ModelKnowledgeStatus>();
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<KnowledgeFailure>();
  useEffect(() => {
    let live = true;
    void run('model.knowledge.status', {}).then(
      (raw) => {
        if (live) {
          setStatus(asStatus(raw));
        }
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [run]);
  const refresh = () => {
    if (refreshing) {
      return;
    }
    setRefreshing(true);
    setError(undefined);
    void run('model.knowledge.refresh', {})
      .then((raw) => setStatus(asStatus(raw) ?? status))
      .catch((cause: unknown) => setError(knowledgeFailureOf(cause)))
      .finally(() => setRefreshing(false));
  };
  const setAutoUpdate = (enabled: boolean) => {
    setError(undefined);
    const previous = status;
    if (previous !== undefined) {
      setStatus({ ...previous, autoUpdate: enabled });
    }
    void run('model.knowledge.set-auto-update', { enabled }).catch((cause: unknown) => {
      setStatus(previous);
      setError(knowledgeFailureOf(cause));
    });
  };
  return (
    <section className={styles.knowledge} data-model-knowledge="true">
      <h4 className={styles.detailHead}>模型资料库</h4>
      <p className={styles.hint}>
        记录模型的上下文、思考与输入输出能力。更新时仅从 models.dev
        下载公开数据，不发送密钥和模型列表。
      </p>
      {error === undefined ? null : (
        <Alert
          type="error"
          showIcon
          title={error.title}
          description={error.description}
          data-model-knowledge-error="true"
        />
      )}
      <div className={styles.knowledgeActions}>
        <label className={styles.switchLabel}>
          <Switch
            size="small"
            aria-label="读取模型时自动更新"
            data-model-auto-update="true"
            disabled={props.disabled || status === undefined}
            checked={status?.autoUpdate ?? false}
            onChange={setAutoUpdate}
          />
          读取模型时自动更新
        </label>
        <Button
          size="small"
          icon={
            <RefreshIcon waiting={refreshing}>
              <ArrowsClockwise size={14} />
            </RefreshIcon>
          }
          aria-busy={refreshing}
          aria-disabled={refreshing}
          disabled={props.disabled}
          data-model-knowledge-refresh="true"
          onClick={refresh}
        >
          立即更新
        </Button>
        {status === undefined ? null : (
          <span className={styles.hint} data-model-knowledge-version="true">
            {updatedLabel(status)}
          </span>
        )}
      </div>
    </section>
  );
}
