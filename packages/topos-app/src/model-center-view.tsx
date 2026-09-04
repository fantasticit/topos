import { Alert, Button, Space, Tag, Tooltip } from 'antd';
import { Copy, Pencil, RefreshCw, Trash2 } from 'lucide-react';

import type { ListedModel, ListedModelChannel } from './live-state.js';
import { isListedModelCompatible, MAIN_MODEL_REQUIREMENTS } from './model-compatibility.js';
import type { DefaultModelSelection } from './use-default-model-selection.js';
import styles from './model-center.module.css';

export function ChannelSummary(props: { channel: ListedModelChannel; count: number }) {
  return (
    <div className={styles.channelSummary}>
      <strong>{props.channel.displayName}</strong>
      <span>
        {props.channel.providerId ?? '自定义'} · {props.channel.baseUrl}
      </span>
      <Space size={4}>
        <Tag>{props.count} 个配置</Tag>
        <Tag
          color={props.channel.apiKeySet || props.channel.auth === 'none' ? 'success' : 'warning'}
        >
          {channelKeyStatus(props.channel)}
        </Tag>
      </Space>
    </div>
  );
}

export function ChannelActions(props: {
  channel: ListedModelChannel;
  disabled: boolean;
  syncing: boolean;
  onSync: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const action = (callback: () => void) => (event: React.MouseEvent) => {
    event.stopPropagation();
    callback();
  };
  return (
    <Space
      className={styles.channelActions ?? ''}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.stopPropagation();
        }
      }}
    >
      <Tooltip title="刷新模型列表">
        <Button
          aria-label="刷新模型列表"
          icon={<RefreshCw size={14} />}
          loading={props.syncing}
          disabled={props.disabled || props.syncing}
          onClick={action(props.onSync)}
        />
      </Tooltip>
      <Tooltip title="修改渠道">
        <Button
          aria-label="修改渠道"
          icon={<Pencil size={14} />}
          disabled={props.disabled}
          onClick={action(props.onEdit)}
        />
      </Tooltip>
      <Tooltip title="删除渠道">
        <Button
          aria-label="删除渠道"
          danger
          icon={<Trash2 size={14} />}
          disabled={props.disabled}
          onClick={action(props.onRemove)}
        />
      </Tooltip>
    </Space>
  );
}

export function ProfileList(props: {
  models: readonly ListedModel[];
  currentModelId: string | null;
  selection: DefaultModelSelection;
  onEdit: (model: ListedModel) => void;
  onCopy: (model: ListedModel) => void;
  onRemove: (model: ListedModel) => void;
}) {
  if (props.models.length === 0) {
    return (
      <Alert type="info" showIcon title="该渠道尚无模型配置。请刷新模型列表，或手动添加模型。" />
    );
  }
  return (
    <div className={styles.list}>
      {props.models.map((model) => (
        <article
          key={model.id}
          className={styles.item}
          data-model-profile={model.id}
          data-model-current={String(props.currentModelId === model.id)}
        >
          <div className={styles.itemMain}>
            <div className={styles.itemName}>
              {model.displayName}
              {props.currentModelId === model.id ? <Tag color="success">默认对话模型</Tag> : null}
              {props.currentModelId !== model.id &&
              isListedModelCompatible(model, MAIN_MODEL_REQUIREMENTS) ? (
                <Button
                  type="link"
                  size="small"
                  data-model-select-default={model.id}
                  disabled={props.selection.disabled}
                  loading={props.selection.pendingId === model.id}
                  onClick={() => props.selection.select(model.id)}
                >
                  设为默认
                </Button>
              ) : null}
            </div>
            <div className={styles.itemMeta}>
              <span className={styles.remoteId}>{model.remoteModelId}</span>
              <Tag>{purposeLabel(model.purpose)}</Tag>
              <span>
                {model.inputModalities.join('、')} → {model.outputModalities.join('、')}
              </span>
            </div>
            {model.references.length === 0 ? null : (
              <span className={styles.references}>引用：{model.references.join('、')}</span>
            )}
          </div>
          <Space>
            <Tooltip title="修改配置">
              <Button
                aria-label="修改配置"
                icon={<Pencil size={14} />}
                onClick={() => props.onEdit(model)}
              />
            </Tooltip>
            <Tooltip title="复制配置">
              <Button
                aria-label="复制配置"
                icon={<Copy size={14} />}
                onClick={() => props.onCopy(model)}
              />
            </Tooltip>
            <Tooltip title="删除配置">
              <Button
                aria-label="删除配置"
                danger
                icon={<Trash2 size={14} />}
                onClick={() => props.onRemove(model)}
              />
            </Tooltip>
          </Space>
        </article>
      ))}
    </div>
  );
}

export function ReferenceImpact(props: { references: readonly string[] }) {
  return props.references.length === 0 ? (
    <p data-model-reference-impact="none">该配置当前未被引用。</p>
  ) : (
    <div data-model-reference-impact={String(props.references.length)}>
      <p>确认后将解除以下引用：</p>
      <ul>
        {props.references.map((reference) => (
          <li key={reference}>{reference}</li>
        ))}
      </ul>
    </div>
  );
}

export function purposeLabel(purpose: ListedModel['purpose']): string {
  return {
    chat: '对话',
    embedding: '向量嵌入',
    rerank: '重排序',
    'image-generation': '图像生成',
    unclassified: '待分类',
  }[purpose];
}

export function channelKeyStatus(channel: ListedModelChannel): string {
  if (channel.auth === 'none') {
    return '无需密钥';
  }
  return channel.apiKeySet ? '已配置密钥' : '未配置密钥';
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function aliasesOf(
  models: readonly ListedModel[],
  channelId: string,
  exceptId?: string,
): readonly string[] {
  return models
    .filter((model) => model.channelId === channelId && model.id !== exceptId)
    .map((model) => model.displayName.trim());
}
