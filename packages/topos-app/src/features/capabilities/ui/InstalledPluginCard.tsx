import { PluginConnectionBadge } from './PluginConnection.js';
import type { PluginManagementBridge } from '../model/plugin-management.js';
import { pluginCategoryGlyphOf } from './capability-identity.js';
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
  readonly bridge?: PluginManagementBridge | undefined;
  readonly row: PluginCatalogRow;
  readonly capabilities: readonly CapabilityRow[];
  readonly rejections: readonly ShownRejection[];
  readonly onDetail: () => void;
  readonly onSetEnabled: ((id: string, enabled: boolean) => Promise<void>) | undefined;
}) {
  const block = props.capabilities.find((entry) => entry.packageName === props.row.id);
  const Glyph = pluginCategoryGlyphOf(props.row);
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
    <article data-wallpaper-surface className={styles.card} data-catalog-plugin={props.row.id}>
      <button
        type="button"
        aria-label={props.row.capability.title}
        className={styles.cardOpen}
        onClick={props.onDetail}
      >
        <span className={styles.cardIcon} aria-hidden="true">
          <Glyph size={24} />
        </span>
        <span className={styles.copy}>
          <span className={styles.cardHeading}>
            <strong>{props.row.capability.title}</strong>
            <span className={styles.badge}>
              {props.row.source === 'bundled' ? '随应用提供' : '本地安装'}
            </span>
            {props.row.state === 'active' ? null : (
              <span className={styles.badge}>{pluginStateLabel(props.row.state)}</span>
            )}
            {block === undefined || capabilityStatus(block) === null ? null : (
              <span className={styles.badge}>{capabilityStatus(block)}</span>
            )}
            <PluginConnectionBadge
              bridge={props.bridge}
              pluginId={props.row.id}
              connection={props.row.connection}
            />
            {props.rejections.length === 0 ? null : (
              <span className={styles.badge}>部分命令不可用</span>
            )}
          </span>
          <span className={styles.summary}>{props.row.capability.description}</span>
        </span>
      </button>
      <div className={styles.cardActions}>
        {toggle && block !== undefined ? (
          <CapabilityEnableAction
            block={block}
            capabilities={props.capabilities}
            onSetEnabled={setEnabled}
          />
        ) : (
          <ActionButton size="small" onClick={props.onDetail}>
            详情
          </ActionButton>
        )}
      </div>
      {failed ? (
        <p className={styles.cardError} role="alert">
          启用状态未能保存，请重试。
        </p>
      ) : null}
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

/** 列表只保留摘要，完整原因集中在详情。 */
export function InstalledPluginDetails(props: {
  readonly pluginId: string;
  readonly capabilities: readonly CapabilityRow[];
  readonly rejections: ReadonlyMap<string, readonly ShownRejection[]>;
}) {
  const block = props.capabilities.find((entry) => entry.packageName === props.pluginId);
  return (
    <section aria-label="运行状态">
      {block === undefined ? null : (
        <CapabilityReason block={block} capabilities={props.capabilities} />
      )}
      <RejectedCommands items={props.rejections.get(props.pluginId) ?? []} />
    </section>
  );
}
