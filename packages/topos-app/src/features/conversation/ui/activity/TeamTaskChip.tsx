/**
 * **短号的唯一渲染点**（`topos-team-orchestration` D8 第二条）。
 *
 * ## 这条约束这一轮被改过，改的是它而不是参考图
 *
 * D8 第二条原本写的是「短号**永远**与标题同时出现」。那句话有个洞：它把短号当成了
 * `workId` 的同类。**两者的区别在「当屏可解析」这五个字上**——`workId` 是不透明串，
 * 摆出来用户在整个界面上都找不到它对应什么（本仓修过两次，`process-names.ts` 的
 * `PROCESS_KIND_LABELS` 上方记着两次实测原话）；而短号是**本面板派生的**，同一屏的
 * 依赖图区就是它与标题的对应表，用户扫一眼就解析得了。
 *
 * 新的约束：**短号可以单独出现，前提是同一面板内给出了它与标题的对应**；单独出现时
 * **必须带 `title` 属性给出完整标题**——依赖图区被折叠时那张对应表就没了，`title`
 * 是那一刻唯一的退路。
 *
 * **禁令没有被放宽。** 禁的是不透明标识上屏。下一个人拿这条去放行一个真 `workId`，
 * 那是这份裁决没写清楚的错：`workId` 在这个界面上没有任何一处对应表，也不该有。
 *
 * ## 为什么仍然是一个组件
 *
 * 三个消费者（成员卡的分派徽章、依赖图的节点、详情卡的上下游）各拼各的话，**必然有
 * 一处忘了 `title`**——而漏掉的那一处不报错，只是安静地把一个当屏解析不了的短号摆上屏。
 * 用例那条「每一处 `data-task-code` 都在一个带 `title` 的 `data-task-ref` 里」守的就是它。
 */
import type { TeamTaskPhase } from '@/features/conversation/model/activity/team-activity-data.js';
import styles from '@/features/conversation/ui/activity/team-activity.module.css';
import { mentionPlainText } from '@/shared/lib/mention.js';
import { MentionText } from '@/shared/ui/MentionText.js';
import type { AgentTone } from '@/shared/lib/agent-identity.js';

export function TeamTaskChip(props: {
  code: string;
  title: string;
  tone: AgentTone;
  phase: TeamTaskPhase;
  /** 节点那一档要在短号前面画一枚状态圆点，徽章那一档不画。 */
  dot?: boolean;
  /**
   * `block` 是依赖图节点用的**两行版**（短号 + 标题），它就是全屏那张对应表本身；
   * `inline` 是徽章用的**单短号版**，标题只进 `title` 属性。
   */
  layout?: 'inline' | 'block';
}) {
  const layout = props.layout ?? 'inline';
  return (
    <span
      className={layout === 'block' ? (styles.taskRefBlock ?? '') : (styles.taskRef ?? '')}
      data-task-ref=""
      data-task-phase={props.phase}
      data-tone={props.tone}
      /* **单独出现的短号靠它解析**，见文件头。两档都带，缺一档就是缺一条退路。 */
      title={`${props.code} ${mentionPlainText(props.title)}`}
    >
      <span className={styles.taskCodeRow ?? ''}>
        {props.dot === true ? <span className={styles.taskDot ?? ''} aria-hidden="true" /> : null}
        <span className={styles.taskCode ?? ''} data-task-code={props.code}>
          {props.code}
        </span>
      </span>
      {layout === 'block' ? (
        <span className={styles.taskTitle ?? ''} data-task-title="">
          <MentionText text={props.title} />
        </span>
      ) : null}
    </span>
  );
}
