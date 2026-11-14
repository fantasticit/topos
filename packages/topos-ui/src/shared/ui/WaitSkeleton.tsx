import { Skeleton } from 'antd';
import { useWaitIndicator } from './use-wait-indicator.js';
import styles from './wait-feedback.module.css';

export function WaitSkeleton(props: {
  readonly label?: string;
  readonly rows?: number;
  readonly className?: string | undefined;
}) {
  // 正文就绪后立即接替骨架；不要靠占位压住真实结果。
  const visible = useWaitIndicator(true, undefined, 0);
  return (
    <div
      className={props.className}
      aria-busy={props.label === undefined ? undefined : true}
      role={props.label === undefined ? undefined : 'status'}
    >
      {props.label === undefined ? null : <span className={styles.srOnly}>{props.label}</span>}
      {visible ? (
        <Skeleton
          className={styles.skeleton ?? ''}
          active
          title={false}
          paragraph={{ rows: props.rows ?? 3 }}
        />
      ) : null}
    </div>
  );
}
