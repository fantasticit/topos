/**
 * **短号与标题的唯一渲染点**（`topos-team-orchestration` D8 第二条硬约束）。
 *
 * D8 只给了短号两条硬约束，第二条是「**永远与标题同时出现**」：一个孤零零的 `t3`
 * 与一串 `1391874d-6d2c-…` 对第一次打开这个产品的人是同一件东西——都读不出是哪一项，
 * 而摆不透明标识正是这个仓库**修过两次**的毛病（`process-names.ts` 的
 * `PROCESS_KIND_LABELS` 上方记着两次实测原话）。短号是那条禁令的**替代品，不是它的
 * 豁免**。
 *
 * 因此这一格单独成一个组件，而不是让三个消费者（成员卡的分派徽章、依赖图的节点、
 * 详情卡的上下游）各拼各的两行字：**拼三遍必然有一遍只拼了短号**，而漏掉的那一处
 * 不报错，只是安静地把一个不可读的标识摆上屏。用例那条「每一处 `data-task-code`
 * 都在同一个 `data-task-ref` 里带着 `data-task-title`」守的就是这件事。
 *
 * **参考图在这一格上是错的**：它的成员卡与详情卡里短号是单独出现的（`t1`、`t3`、
 * 「等待 t1、t2」）。照抄会把 D8 第二条作废，所以这里不抄。
 */
import type { TeamTaskPhase } from './team-activity-data.js';
import type { AgentTone } from './agent-identity.js';
import styles from './team-activity.module.css';

export function TeamTaskChip(props: {
  code: string;
  title: string;
  tone: AgentTone;
  phase: TeamTaskPhase;
  /** 节点那一档要在短号前面画一枚状态圆点，徽章那一档不画。 */
  dot?: boolean;
  /** `block` 是依赖图节点用的两行版，`inline` 是徽章用的一行版。 */
  layout?: 'inline' | 'block';
}) {
  const layout = props.layout ?? 'inline';
  return (
    <span
      className={layout === 'block' ? (styles.taskRefBlock ?? '') : (styles.taskRef ?? '')}
      data-task-ref=""
      data-task-phase={props.phase}
      data-tone={props.tone}
      title={`${props.code} ${props.title}`}
    >
      <span className={styles.taskCodeRow ?? ''}>
        {props.dot === true ? <span className={styles.taskDot ?? ''} aria-hidden="true" /> : null}
        <span className={styles.taskCode ?? ''} data-task-code={props.code}>
          {props.code}
        </span>
      </span>
      <span className={styles.taskTitle ?? ''} data-task-title="">
        {props.title}
      </span>
    </span>
  );
}
