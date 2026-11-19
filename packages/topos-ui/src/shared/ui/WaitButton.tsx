import { Spin, type ButtonProps } from 'antd';
import { Button } from '../../illustrated/controls.js';
import { useWaitIndicator } from './use-wait-indicator.js';
import styles from './wait-feedback.module.css';

export function WaitButton({
  waiting,
  onClick,
  className,
  icon,
  ...props
}: Omit<ButtonProps, 'loading'> & { readonly waiting: boolean }) {
  const indicator = useWaitIndicator(waiting);
  return (
    <Button
      {...props}
      className={[styles.waitButton, className].filter(Boolean).join(' ')}
      aria-busy={waiting}
      aria-disabled={waiting || props.disabled}
      icon={
        <span className={styles.actionIcon} data-wait-indicator={indicator} aria-hidden="true">
          <span className={styles.originalIcon}>{icon}</span>
          {indicator ? <Spin size="small" className={styles.actionSpinner ?? ''} /> : null}
        </span>
      }
      onClick={(event) => {
        if (waiting) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
    />
  );
}
