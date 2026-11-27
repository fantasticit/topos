import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import styles from '../../shared/ui/sidebar.module.css';

/** 折栏时那张浮层里的空态。同一个判据，同一句话。 */
export function TaskListEmpty(props: { readonly loading: boolean }) {
  return props.loading ? (
    <WaitSkeleton className={styles.sectionTitle} label="正在载入工作区与任务" />
  ) : (
    <div className={styles.sectionTitle}>还没有任务</div>
  );
}
