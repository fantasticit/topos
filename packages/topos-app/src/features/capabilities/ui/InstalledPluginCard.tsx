import { CircleAlert } from 'lucide-react';
import { useState } from 'react';
import { ActionButton, Switch, Tooltip } from '@topos/ui/v6.js';
import { usePluginConnection } from '../application/use-plugin-connection.js';
import type { PluginManagementBridge } from '../model/plugin-management.js';
import { declaresConnection, type PluginCatalogRow } from '../model/plugin-catalog.js';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import type { ShownRejection } from '@/features/capabilities/model/index.js';
import {
  CapabilityEnableAction,
  CapabilityReason,
  capabilityToggleAvailable,
} from './CapabilityPane.js';
import { connectionStateLabel } from './PluginConnection.js';
import { PluginCatalogIcon } from './PluginCatalogIcon.js';
import { RejectedCommands } from './RejectedCommands.js';
import styles from './plugin-management.module.css';

export function InstalledPluginCard(props: {
  readonly bridge?: PluginManagementBridge | undefined;
  readonly row: PluginCatalogRow;
  readonly capabilities: readonly CapabilityRow[];
  readonly rejections: readonly ShownRejection[];
  readonly onDetail: () => void;
  readonly onConfigure?: (() => void) | undefined;
  readonly onSetEnabled: ((id: string, enabled: boolean) => Promise<void>) | undefined;
}) {
  const block = props.capabilities.find((entry) => entry.packageName === props.row.id);
  const enabled = block?.enabled ?? props.row.state !== 'disabled';
  const hasConnection = declaresConnection(props.row);
  const connection = usePluginConnection(props.bridge, props.row.id, hasConnection && enabled);
  const [failed, setFailed] = useState(false);
  const needsConnection = hasConnection && enabled && connection.value?.state !== 'connected';
  const needsConfig = block?.needsConfig !== undefined;
  let status: string | undefined;
  if (needsConnection) {
    status = connection.value ? connectionStateLabel(connection.value) : '正在检查连接';
  } else if (needsConfig) {
    status = '需要配置';
  } else if (block?.blockedBy) {
    status = '依赖未启用';
  } else if (!['active', 'disabled'].includes(props.row.state)) {
    status = '部分能力不可用';
  }
  const setEnabled = async (id: string, value: boolean) => {
    setFailed(false);
    try {
      await props.onSetEnabled?.(id, value);
    } catch {
      setFailed(true);
    }
  };
  return (
    <article data-wallpaper-surface className={styles.card} data-catalog-plugin={props.row.id}>
      <button
        type="button"
        aria-label={props.row.capability.title}
        className={styles.cardOpen}
        onClick={props.onDetail}
      >
        <span data-plugin-icon className={styles.cardIcon} aria-hidden="true">
          <PluginCatalogIcon row={props.row} size={24} />
        </span>
        <span className={styles.copy}>
          <span className={styles.cardHeading}>
            <strong>{props.row.capability.title}</strong>
            {props.row.source === 'local' ? <span className={styles.badge}>本地安装</span> : null}
            {status ? (
              <span className={styles.badge} title={connection.value?.reason}>
                <CircleAlert size={13} aria-hidden="true" />
                {status}
              </span>
            ) : null}
            {props.rejections.length ? <span className={styles.badge}>部分命令不可用</span> : null}
          </span>
          <span className={styles.summary}>{props.row.capability.description}</span>
        </span>
      </button>
      <div className={styles.cardActions}>
        <CardAction
          onConfigure={hasConnection && enabled ? props.onConfigure : undefined}
          block={block}
          enabled={enabled}
          needsConnection={needsConnection && connection.value?.state !== 'needs-config'}
          needsConfig={needsConfig || connection.value?.state === 'needs-config'}
          capabilities={props.capabilities}
          onDetail={props.onDetail}
          onSetEnabled={props.onSetEnabled === undefined ? undefined : setEnabled}
        />
      </div>
      {failed ? (
        <p className={styles.cardError} role="alert">
          启用状态未能保存，请重试。
        </p>
      ) : null}
    </article>
  );
}

/** 列表只保留摘要，完整原因集中在详情。 */
export function InstalledPluginDetails(props: {
  readonly pluginId: string;
  readonly capabilities: readonly CapabilityRow[];
  readonly rejections: ReadonlyMap<string, readonly ShownRejection[]>;
}) {
  const block = props.capabilities.find((entry) => entry.packageName === props.pluginId);
  if (block?.needsConfig === undefined && !props.rejections.get(props.pluginId)?.length) {
    return null;
  }
  return (
    <section aria-label="运行状态">
      {block?.needsConfig === undefined ? null : (
        <CapabilityReason block={block} capabilities={props.capabilities} />
      )}
      <RejectedCommands items={props.rejections.get(props.pluginId) ?? []} />
    </section>
  );
}

function CardAction(props: {
  onConfigure: (() => void) | undefined;
  block: CapabilityRow | undefined;
  enabled: boolean;
  needsConnection: boolean;
  needsConfig: boolean;
  capabilities: readonly CapabilityRow[];
  onDetail(): void;
  onSetEnabled: ((id: string, enabled: boolean) => Promise<void>) | undefined;
}) {
  const { block } = props;
  if (props.onConfigure) {
    return (
      <ActionButton size="small" onClick={props.onConfigure}>
        配置
      </ActionButton>
    );
  }
  if (props.needsConnection || props.needsConfig || block?.blockedBy) {
    return (
      <ActionButton size="small" onClick={props.onDetail}>
        {props.needsConnection ? '连接' : '配置'}
      </ActionButton>
    );
  }
  if (block !== undefined && !capabilityToggleAvailable(block)) {
    const reason =
      block.pinned ??
      (block.lockedBy ? '由部署策略管理，无法在此更改。' : '此插件由其他必需能力管理。');
    return (
      <Tooltip title={reason}>
        <span tabIndex={0} aria-label="由应用管理">
          <Switch checked={props.enabled} disabled />
        </span>
      </Tooltip>
    );
  }
  if (block && props.onSetEnabled) {
    return (
      <CapabilityEnableAction
        block={block}
        capabilities={props.capabilities}
        onSetEnabled={props.onSetEnabled}
      />
    );
  }
  return (
    <ActionButton size="small" onClick={props.onDetail}>
      详情
    </ActionButton>
  );
}
