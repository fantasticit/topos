import { PuzzlePiece } from '@phosphor-icons/react';
import { ActionButton } from '@topos/ui/v6.js';
import { useState } from 'react';
import type { PluginCatalogRow } from '@/features/capabilities/model/plugin-catalog.js';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import type { ShownRejection } from '@/features/capabilities/model/index.js';
import { CapabilityEnableAction, CapabilityReason } from './CapabilityPane.js';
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
        <PuzzlePiece size={22} />
      </span>
      <div className={styles.copy}>
        <h3>
          <button type="button" className={styles.name} onClick={props.onDetail}>
            {props.row.capability.title}
          </button>
        </h3>
        <p>{props.row.capability.description}</p>
        <small>
          {props.row.source === 'bundled' ? '随应用提供' : '本地安装'} · {props.row.version}
        </small>
        {props.row.state === 'active' ? null : (
          <p role="status">{pluginStateLabel(props.row.state)}</p>
        )}
        {block === undefined ? null : (
          <CapabilityReason block={block} capabilities={props.capabilities} />
        )}
        <RejectedCommands items={props.rejections} />
        {failed ? <p role="alert">启用状态未能保存，请重试。</p> : null}
      </div>
      <div className={styles.cardActions}>
        {block === undefined || props.onSetEnabled === undefined ? null : (
          <CapabilityEnableAction
            block={block}
            capabilities={props.capabilities}
            onSetEnabled={setEnabled}
          />
        )}
        <ActionButton onClick={props.onDetail}>管理</ActionButton>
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
