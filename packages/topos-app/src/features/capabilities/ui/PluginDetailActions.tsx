import { CircleCheck, CircleAlert, CircleOff } from 'lucide-react';
import styles from './plugin-management.module.css';
import { ActionButton } from '@topos/ui/v6.js';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { useState } from 'react';
import { capabilityToggleAvailable } from './CapabilityPane.js';

/** 配置与启用各自沿用公开入口；运行状态不推断外部账号的授权状态。 */
export function PluginDetailActions(props: {
  readonly pluginId: string;
  readonly state: string;
  readonly capabilities: readonly CapabilityRow[];
  readonly onConfigure: (() => void) | undefined;
  readonly onSetEnabled: ((id: string, enabled: boolean) => Promise<void>) | undefined;
}) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const block = props.capabilities.find((entry) => entry.packageName === props.pluginId);
  const disabled = block === undefined ? props.state === 'disabled' : !block.enabled;
  let status = '已启用';
  if (disabled) {
    status = '已停用';
  } else if (block?.needsConfig) {
    status = '需要配置';
  }
  const canEnable =
    disabled &&
    block !== undefined &&
    props.onSetEnabled !== undefined &&
    capabilityToggleAvailable(block);
  let action =
    props.onConfigure === undefined ? null : (
      <ActionButton size="small" onClick={props.onConfigure}>
        配置
      </ActionButton>
    );
  if (canEnable && block !== undefined) {
    action = (
      <ActionButton
        size="small"
        loading={pending}
        disabled={pending}
        onClick={() => {
          setPending(true);
          setFailed(false);
          void props.onSetEnabled!(block.packageName, true)
            .catch(() => setFailed(true))
            .finally(() => setPending(false));
        }}
      >
        启用
      </ActionButton>
    );
  }
  const StatusIcon = disabled ? CircleOff : CircleCheck;
  return (
    <div className={styles.detailActions}>
      <p role="status" className={styles.badge}>
        {block?.needsConfig ? <CircleAlert size={14} /> : <StatusIcon size={14} />}
        {block !== undefined || props.state === 'active' || disabled ? status : '部分能力不可用'}
      </p>
      {action}
      {failed ? <p role="alert">启用状态未能保存，请重试。</p> : null}
    </div>
  );
}
