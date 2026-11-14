import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import styles from '../../shared/ui/sidebar.module.css';

/**
 * **「工作区 · 任务」那一行上的字。**
 *
 * ## 为什么把它从侧栏里摘出来
 *
 * 它在两处出现（展开态的节头、折栏时那张任务浮层），而两处都要答同一个问题：
 * **此刻是"还没问过"还是"问过了确实是空"**。抄两遍的下场是改一处——半年后一处说
 * 「正在载入」、另一处仍然写着两个零。
 *
 * ## 两个零为什么是谎
 *
 * 宿主首轮拉取要几百毫秒（`bootstrapHost` 逐条问工作区、模型、能力块）。这一行从
 * 第一帧起就把空数组渲染成「工作区 (0) · 任务 (0)」，而那句话的意思是"您没有任务"。
 * 随后它跳成真实数字。用户看到的不是加载慢，是界面先说了一句假话再改口。
 *
 * **加载态不许赖着不走**：一台确实什么都没有的新机器，问完之后照样要给出零——
 * 那时候的零是结论。判据因此是 `loading`（`live.bootstrapped` 的反面），
 * 不是"数组空不空"。
 */
export function TaskCountsLabel(props: {
  readonly loading: boolean;
  readonly workspaces: number;
  readonly matched: number;
  /** 筛选打开时才给：显示成「已筛出 / 总数」。 */
  readonly total?: number | undefined;
}) {
  if (props.loading) {
    return <span>正在载入任务</span>;
  }
  const filter = props.total === undefined ? '' : ` ${props.matched}/${props.total}`;
  return (
    <span
      data-task-counts="true"
      data-workspaces={String(props.workspaces)}
      title={`${props.workspaces} 个工作区 · ${props.matched} 项任务`}
    >
      工作区{filter}
    </span>
  );
}

/** 折栏时那张浮层里的空态。同一个判据，同一句话。 */
export function TaskListEmpty(props: { readonly loading: boolean }) {
  return props.loading ? (
    <WaitSkeleton className={styles.sectionTitle} label="正在载入工作区与任务" />
  ) : (
    <div className={styles.sectionTitle}>还没有任务</div>
  );
}
