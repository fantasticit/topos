/**
 * 选中工作项的详情卡：面板最底下那一块（`topos-team-orchestration` D7）。
 *
 * **三行，与参考图逐行对应**：
 *
 * ```
 * ┌────────────────────────────────────────────┐
 * │ ● t3  复核结论                    [等待前置] │  ← 这是哪一项 + 状态
 * │ 归属 周稚 · 等待 t1                         │  ← 归谁、被谁挡着
 * │ 无下游工作项                                │  ← 完成之后能推进谁
 * └────────────────────────────────────────────┘
 * ```
 *
 * **第一行是短号 + 完整标题**（它与依赖图区一起构成短号的对应表）；**第二、三行只出
 * 短号**，完整标题进 `title` 属性——D8 第二条这一轮改过，理由整段写在
 * `TeamTaskChip.tsx` 的文件头：禁的是**不透明标识**上屏，而短号是当屏解析得了的派生
 * 可读物。
 *
 * **第 3 行为什么 0 条也要摆**：一条「无下游工作项」与一格空白，对用户是两件事——
 * 前者说的是"到此为止了"，后者说不出任何事。这与 `TeamBoard.tsx` 里「留言那半截总是
 * 在场（哪怕是 0 条）」是同一条判据。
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

/** 一串短号。**空的那一档说一句话，不留一格空白。** */
function TeamTaskRelation(props: {
  label: string;
  empty: string;
  related: readonly TeamTaskNode[];
}) {
  return (
    <>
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
    </>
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
  const upstream = pick(task.dependsOn);
  const downstream = pick(task.dependents);
  return (
    <div className={styles.detail ?? ''} data-team-task-detail="" data-task-id={task.workId}>
      <div className={styles.detailHead ?? ''}>
        <TeamTaskChip
          code={task.code}
          title={task.title}
          tone={task.tone}
          phase={task.phase}
          dot
          layout="block"
        />
        <span className={styles.detailStatus ?? ''} data-tone={task.tone}>
          {task.statusLabel}
        </span>
      </div>
      {/*
       * 参考图第二行把「归谁」与「等谁」并成一句，中间一个间隔点。
       *
       * **那个点只在两边都是肯定陈述时才摆**（评审 finding 7）：一项既没分派、又无
       * 前置时，无条件渲染会得到「尚未分派给成员 · 无前置工作项」——两句否定句中间
       * 架着一个分隔符，而参考图那个点分隔的是「归属 X」与「等待 t1」两个**事实**。
       */}
      <div className={styles.detailRow ?? ''} data-detail-owner="">
        <span className={styles.detailLabel ?? ''}>
          {owner === undefined ? '尚未分派给成员' : `归属 ${owner}`}
        </span>
        {owner === undefined || upstream.length === 0 ? null : (
          <span className={styles.detailLabel ?? ''} aria-hidden="true">
            ·
          </span>
        )}
        <span
          className={styles.detailRelation ?? ''}
          data-detail-upstream=""
          data-count={upstream.length}
        >
          <TeamTaskRelation label="等待" empty="无前置工作项" related={upstream} />
        </span>
      </div>
      <div
        className={styles.detailRow ?? ''}
        data-detail-downstream=""
        data-count={downstream.length}
      >
        <TeamTaskRelation label="完成后可推进" empty="无下游工作项" related={downstream} />
      </div>
    </div>
  );
}
