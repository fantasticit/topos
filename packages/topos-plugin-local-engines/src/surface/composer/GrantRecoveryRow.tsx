/**
 * 输入框恢复行（B-S5）：一句说明（判据表恢复行那一列），需要时附原因行，下面一排恢复动作。
 *
 * 展示态只写进 `data-external-grant-recovery`，不上屏。「打开本机编程助手设置」是动作之一，由
 * 调用方深链到设置里本插件那一节；设置入口打不开时调用方给出 `notice`。
 */
import { Button } from '@topos/ui/controls.js';
import { Warning } from '@phosphor-icons/react';

import type { GrantRecovery } from '../entries/use-grant-recovery.js';
import { ENGINE_ACTION_LABELS, type EngineAction } from '../model/engine-view.js';
import styles from './external-grant.module.css';

const PRIMARY: ReadonlySet<EngineAction> = new Set(['use-local-account', 'reauthorize', 'login']);

export function GrantRecoveryRow(props: {
  readonly recovery: GrantRecovery;
  readonly notice?: string | undefined;
  readonly onConfigure: () => void;
}) {
  const { recovery } = props;
  const perform = (action: EngineAction) =>
    action === 'open-settings' ? props.onConfigure() : recovery.onAction(action);
  return (
    <div
      className={styles.grant}
      data-external-grant="true"
      data-external-grant-state="problem"
      data-external-grant-recovery={recovery.display}
      role="status"
      aria-live="polite"
    >
      <div className={styles.head}>
        <span className={styles.mark} aria-hidden="true">
          <Warning size={13} />
        </span>
        <span className={styles.summary} data-external-grant-summary="true">
          {recovery.message}
          {recovery.reason === undefined ? null : (
            <span className={styles.detail} data-external-grant-detail="true">
              {recovery.reason.source}
              {recovery.reason.text}
            </span>
          )}
          {props.notice === undefined ? null : (
            <span className={styles.detail} data-external-grant-notice="true">
              {props.notice}
            </span>
          )}
          {recovery.pending ? (
            <span className={styles.term} data-external-grant-pending="true">
              尚未发送任务
            </span>
          ) : null}
        </span>
      </div>
      <div className={styles.actions}>
        {recovery.actions.map((action) => (
          <Button
            key={action}
            size="small"
            type={PRIMARY.has(action) ? 'primary' : 'default'}
            data-external-grant-action={action}
            loading={recovery.busy === action}
            aria-busy={recovery.busy === action}
            disabled={recovery.busy !== undefined && recovery.busy !== action}
            onClick={() => perform(action)}
          >
            {ENGINE_ACTION_LABELS[action]}
          </Button>
        ))}
      </div>
    </div>
  );
}
