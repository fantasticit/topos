/**
 * 授权行的恢复态（P0-A，初稿 S06–S09）：一句已批准的提示，下面一排恢复动作。
 *
 * 与授权说明同一个位置、同一张卡的最后一段，只是内容换成「为什么现在发不出去、下一步做什么」。
 * 类别只写进 `data-external-grant-recovery`，不上屏；没有专门动作的「检查失败」保留设置入口。
 */
import { Button } from '@topos/ui/controls.js';
import { Sliders, Warning } from '@phosphor-icons/react';

import type { GrantRecovery } from '../entries/use-grant-recovery.js';
import { RECOVERY_ACTION_LABELS } from '../model/recovery.js';
import styles from './external-grant.module.css';

export function GrantRecoveryRow(props: {
  readonly recovery: GrantRecovery;
  readonly onConfigure: () => void;
}) {
  const { recovery } = props;
  return (
    <div
      className={styles.grant}
      data-external-grant="true"
      data-external-grant-state="problem"
      data-external-grant-recovery={recovery.kind}
      role="status"
    >
      <div className={styles.head}>
        <span className={styles.mark} aria-hidden="true">
          <Warning size={13} />
        </span>
        <span className={styles.summary} data-external-grant-summary="true">
          {recovery.message}
          {recovery.detail ? (
            <span className={styles.detail} data-external-grant-detail="true">
              {recovery.detail}
            </span>
          ) : null}
          <span className={styles.term}>尚未发送任务</span>
        </span>
      </div>
      <div className={styles.actions}>
        {recovery.actions.map((action) => (
          <Button
            key={action}
            size="small"
            data-external-grant-action={action}
            loading={recovery.busy === action}
            aria-busy={recovery.busy === action}
            disabled={recovery.busy !== undefined && recovery.busy !== action}
            onClick={() => recovery.onAction(action)}
          >
            {RECOVERY_ACTION_LABELS[action]}
          </Button>
        ))}
        {recovery.actions.length === 0 ? (
          <Button
            type="text"
            size="small"
            className={styles.disclose ?? ''}
            data-external-grant-configure="true"
            icon={<Sliders size={13} aria-hidden="true" />}
            onClick={props.onConfigure}
          >
            Agent 运行时设置
          </Button>
        ) : null}
      </div>
    </div>
  );
}
