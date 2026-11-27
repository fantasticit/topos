import { Button, Switch } from '@topos/ui/controls.js';
import styles from './memory-center.module.css';

export function MemoryFormation(props: {
  enabled: boolean;
  pending: boolean;
  blockedReason: string | null;
  onConfigure?: (() => void) | undefined;
  onChange(enabled: boolean): void;
}) {
  return (
    <div className={styles.formation}>
      <div>
        <strong>自动整理记忆</strong>
        <p className={styles.editorHint}>从已完成的对话中提取记忆建议，由您审核后应用。</p>
        {props.blockedReason === null ? null : (
          <div className={styles.formationStatus} role="status">
            <span>{props.blockedReason}</span>
            {props.onConfigure === undefined ? null : (
              <Button type="link" onClick={props.onConfigure}>
                去配置
              </Button>
            )}
          </div>
        )}
      </div>
      <Switch
        checked={props.enabled}
        disabled={props.pending || (!props.enabled && props.blockedReason !== null)}
        data-memory-proposal-formation
        onChange={props.onChange}
      />
    </div>
  );
}
