import { Alert, Button, Space, Tag, Tooltip } from 'antd';
import { Copy, Pencil, Plus, Trash } from '@phosphor-icons/react';

import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';
import type { DefaultModelSelection } from '../application/use-default-model-selection.js';
import { MAIN_MODEL_REQUIREMENTS, isListedModelCompatible } from '../model/model-compatibility.js';
import styles from './model-center.module.css';
import {
  CORE_MODEL_PURPOSE_OPTIONS,
  purposeOptionOf,
  type ModelPurposeOption,
} from '../model/model-purpose-options.js';

export function ChannelSummary(props: { channel: ListedModelChannel; count: number }) {
  return (
    <div className={styles.channelSummary}>
      <strong>{props.channel.displayName}</strong>
      {/*
       * 地址那一格显示**主机与端口**，完整地址进 `title`。
       *
       * 这一行要在一条横排里同时容下渠道名、来源、地址、两枚标记和四颗按钮，地址是最先
       * 被挤掉的那一格——挤到最后屏幕上只剩 `http://…`，那既不是地址也不是信息。而用户
       * 在这一行想确认的本来就是"连的是哪台机器的哪个端口"，协议与路径他不看。
       */}
      <span title={`${props.channel.providerId ?? '自定义'} · ${props.channel.baseUrl}`}>
        {props.channel.providerId ?? '自定义'} · {endpointLabel(props.channel.baseUrl)}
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

/**
 * 端点的短写法：主机加端口，去掉协议与路径。
 *
 * 认不出来的串**原样返回**，不猜也不截断——一个自建网关的地址可能根本不是标准 URL，
 * 而把它砍成半截比完整显示更难辨认。
 */
function endpointLabel(baseUrl: string): string {
  try {
    const url = new URL(baseUrl);
    return url.port === '' ? url.hostname : `${url.hostname}:${url.port}`;
  } catch {
    return baseUrl;
  }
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
      {/*
       * **这颗钮就叫「添加模型」。**
       *
       * 它从前叫「刷新模型列表」，而那个名字只描述了它做的第一步：拉一次渠道目录。
       * 真正打开的是「选择并配置模型」，用户在那里勾目录里的模型、或者直接手动输入一个
       * 标识加进来（`model-catalog-picker.tsx` 的 `addManual`，不依赖目录里有什么）。
       * 也就是说**添加模型的完整路径本来就在这颗钮后面**，名字却说的是刷新——于是它
       * 旁边一度被补过第二颗「添加」，两个入口做同一件事，谁也说不清该点哪个。
       *
       * 按用途起名，那颗多余的就不必存在了。
       */}
      <Tooltip title="添加模型">
        <Button
          aria-label="添加模型"
          icon={<Plus size={14} />}
          loading={props.syncing}
          disabled={props.disabled || props.syncing}
          data-model-profile-add={props.channel.id}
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
      {/*
       * **删除不常驻危险色。**
       *
       * 这一行原本是四颗等大的图标钮，而唯一带颜色的是删除——眼睛第一个落到的正是最
       * 不该点的那个，把注意力从"刷新 / 添加 / 编辑"这些日常动作上抢走。危险性该在
       * **指向它的那一刻**说，不该常驻；真正的闸也不在这一眼，而在点下去之后那句确认
       * （`ModelCenter` 的 `removeChannel` 会问一次，并说清有几个配置会跟着没）。
       */}
      <Tooltip title="删除渠道">
        <Button
          aria-label="删除渠道"
          className={styles.dangerAction ?? ''}
          icon={<Trash size={14} />}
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
  purposeOptions?: readonly ModelPurposeOption[] | undefined;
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
        /*
         * **这一批行是等宿主答完才出现的**：`models` 来自实时状态，连上之前整个是空的
         * （`live-fallbacks.ts` 在未连接时直接给空数组），渠道折叠面板的正文又是首次
         * 展开才挂载——也就是说每一行的第一次上屏都是"这里多了东西"，不是重画。
         * 样式与错峰在 `ui-material.css`，这里只标记。
         *
         * **不会被重放刷成噪音**：行按 `model.id` 复用节点，改一个配置、设一次默认
         * 模型都只更新既有节点；真正重放的只有新增的那一行，以及折叠面板被收起再展开
         * （那一次内容确实是重新出现的）。
         */
        <article
          key={model.id}
          className={styles.item}
          data-enter="true"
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
              <Tag>{purposeLabel(model.purpose, props.purposeOptions)}</Tag>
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
                className={styles.dangerAction ?? ''}
                icon={<Trash size={14} />}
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

export function purposeLabel(
  purpose: ListedModel['purpose'],
  options: readonly ModelPurposeOption[] = CORE_MODEL_PURPOSE_OPTIONS,
): string {
  return purpose === 'unclassified' ? '待分类' : purposeOptionOf(purpose, options).label;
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
