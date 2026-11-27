import { Tooltip } from 'antd';
import { capabilityGlyphOf } from './capability-identity.js';
import { ActionButton } from '@topos/ui/v6.js';
import { useState } from 'react';
import type { PluginCatalogRow } from '@/features/capabilities/model/plugin-catalog.js';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import type { ShownRejection } from '@/features/capabilities/model/index.js';
import {
  CapabilityEnableAction,
  CapabilityReason,
  capabilityToggleAvailable,
} from './CapabilityPane.js';
import { RejectedCommands } from './RejectedCommands.js';
import styles from './plugin-management.module.css';

export function InstalledPluginCard(props: {
  readonly row: PluginCatalogRow;
  readonly capabilities: readonly CapabilityRow[];
  readonly rejections: readonly ShownRejection[];
  readonly onDetail: () => void;
  readonly onSetEnabled: ((id: string, enabled: boolean) => Promise<void>) | undefined;
}) {
  const block = props.capabilities.find((entry) => entry.packageName === props.row.id);
  const Glyph = capabilityGlyphOf(props.row.capability.icon);
  const toggle =
    block !== undefined && props.onSetEnabled !== undefined && capabilityToggleAvailable(block);
  const [failed, setFailed] = useState(false);
  const setEnabled = async (id: string, enabled: boolean) => {
    setFailed(false);
    try {
      await props.onSetEnabled?.(id, enabled);
    } catch {
      setFailed(true);
    }
  };
  return (
    <article className={styles.card} data-catalog-plugin={props.row.id}>
      <span className={styles.cardIcon} aria-hidden="true">
        {Glyph === undefined ? (
          Array.from(props.row.capability.title.trim())[0]?.toLocaleUpperCase()
        ) : (
          <Glyph size={22} />
        )}
      </span>
      <div className={styles.copy}>
        <h3>
          <button type="button" className={styles.name} onClick={props.onDetail}>
            {props.row.capability.title}
          </button>
        </h3>
        <Tooltip title={props.row.capability.description}>
          <p className={styles.summary}>{props.row.capability.description}</p>
        </Tooltip>
        <small>
          {props.row.source === 'bundled' ? '随应用提供' : '本地安装'} · {props.row.version}
        </small>
        {props.row.state === 'active' ? null : (
          <p role="status">{pluginStateLabel(props.row.state)}</p>
        )}
        {block === undefined ? null : (
          <Tooltip title={<CapabilityReason block={block} capabilities={props.capabilities} />}>
            <span className={styles.shortStatus} tabIndex={0}>
              {capabilityStatus(block)}
            </span>
          </Tooltip>
        )}
        {props.rejections.length === 0 ? null : (
          <Tooltip title={<RejectedCommands items={props.rejections} />}>
            <span className={styles.shortStatus} tabIndex={0}>
              部分命令不可用
            </span>
          </Tooltip>
        )}
        {failed ? <p role="alert">启用状态未能保存，请重试。</p> : null}
      </div>
      <div className={styles.cardActions}>
        {toggle && block !== undefined ? (
          <CapabilityEnableAction
            block={block}
            capabilities={props.capabilities}
            onSetEnabled={setEnabled}
          />
        ) : (
          <ActionButton onClick={props.onDetail}>管理</ActionButton>
        )}
      </div>
    </article>
  );
}

function pluginStateLabel(state: string): string {
  if (state === 'disabled') {
    return '已停用';
  }
  if (state === 'degraded') {
    return '部分能力可用';
  }
  return '插件需要处理，请查看详情与配置';
}

function capabilityStatus(block: CapabilityRow): string | null {
  if (block.pinned !== undefined || block.requiredBy !== undefined) {
    return '固定启用';
  }
  if (block.lockedBy !== undefined) {
    return '策略管理';
  }
  if (block.blockedBy !== undefined) {
    return '依赖未启用';
  }
  return block.needsConfig === undefined ? null : '需要配置';
}
