/**
 * 选中工作项的详情卡：面板最底下那一块（`topos-team-orchestration` D7）。
 *
 * 三行，各答一个问题：
 *
 *  1. **这是哪一项**——短号 + 完整标题 + 状态徽章；
 *  2. **归谁**——归属的那位成员；
 *  3. **前后各连着谁**——上游与下游各一行，**两行恒在**（哪怕是 0 条）。
 *
 * **第 3 行为什么 0 条也要摆**：一条「无下游工作项」与一格空白，对用户是两件事——
 * 前者说的是"到此为止了"，后者说不出任何事。这与 `TeamBoard.tsx` 里「留言那半截总是
 * 在场（哪怕是 0 条）」是同一条判据。
 *
 * **上下游列的是短号 + 标题，不是一串短号**（D8，见 `TeamTaskChip.tsx`）。参考图那句
 * 「等待 t1、t2」照抄会把 D8 第二条作废。
 */
import { TeamTaskChip } from './TeamTaskChip.js';
import type { TeamMemberView, TeamTaskNode } from './team-activity-data.js';
import styles from './team-activity.module.css';

function ownerNameOf(task: TeamTaskNode, members: readonly TeamMemberView[]): string | undefined {
  const ref = task.assigneeRef;
  if (ref === undefined || ref === '') {
    return undefined;
  }
  // 名册上查得到就用人名；查不到用成员名本身——那是配置里一个具名条目，不是不透明标识
  // （与 `memberLinesOf` 的回退同一条）。
  return members.find((member) => member.id === ref)?.displayName ?? ref;
}

/** 上游 / 下游那一行。**空的那一档说一句话，不留一格空白。** */
function TeamTaskRelations(props: {
  marker: 'upstream' | 'downstream';
  label: string;
  empty: string;
  related: readonly TeamTaskNode[];
}) {
  const attrs =
    props.marker === 'upstream' ? { 'data-detail-upstream': '' } : { 'data-detail-downstream': '' };
  return (
    <div className={styles.detailRow ?? ''} {...attrs} data-count={props.related.length}>
      <span className={styles.detailLabel ?? ''}>
        {props.related.length === 0 ? props.empty : props.label}
      </span>
      {props.related.map((one) => (
        <TeamTaskChip
          key={one.workId}
          code={one.code}
          title={one.title}
          tone={one.tone}
          phase={one.phase}
        />
      ))}
    </div>
  );
}

export function TeamTaskDetail(props: {
  task: TeamTaskNode;
  tasks: readonly TeamTaskNode[];
  members: readonly TeamMemberView[];
}) {
  const task = props.task;
  const byId = new Map(props.tasks.map((one) => [one.workId, one]));
  const pick = (ids: readonly string[]): readonly TeamTaskNode[] =>
    ids.flatMap((id) => {
      const found = byId.get(id);
      return found === undefined ? [] : [found];
    });
  const owner = ownerNameOf(task, props.members);
  return (
    <div className={styles.detail ?? ''} data-team-task-detail="" data-task-id={task.workId}>
      <div className={styles.detailHead ?? ''}>
        <TeamTaskChip code={task.code} title={task.title} tone={task.tone} phase={task.phase} dot />
        <span className={styles.detailStatus ?? ''} data-tone={task.tone}>
          {task.statusLabel}
        </span>
      </div>
      <div className={styles.detailRow ?? ''} data-detail-owner="">
        <span className={styles.detailLabel ?? ''}>
          {owner === undefined ? '尚未分派给成员' : `归属 ${owner}`}
        </span>
      </div>
      <TeamTaskRelations
        marker="upstream"
        label="需先完成"
        empty="无前置工作项"
        related={pick(task.dependsOn)}
      />
      <TeamTaskRelations
        marker="downstream"
        label="完成后可推进"
        empty="无下游工作项"
        related={pick(task.dependents)}
      />
    </div>
  );
}
