/**
 * 选中工作项的详情卡：面板最底下那一块（`topos-team-orchestration` D7）。
 *
 * **三行，与参考图逐行对应**：
 *
 * ```
 * ┌────────────────────────────────────────────┐
 * │ ● t3  复核结论                        [受阻] │  ← 这是哪一项 + 状态
 * │ 归属 周稚 · 等待 t1                         │  ← 归谁、被谁挡着
 * │ 无下游工作项                                │  ← 完成之后能推进谁
 * └────────────────────────────────────────────┘
 * ```
 *
 * **状态徽章走 `task.statusLabel`**（`processState`），`blocked` 那一档因此是「受阻」
 * ——上一轮做措辞收口时这张图漏改，画着一个组件从来没渲染过的 `[等待前置]`。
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
import type {
  TeamMemberView,
  TeamTaskNode,
} from '@/features/conversation/model/activity/team-activity-data.js';
import { TeamTaskChip } from '@/features/conversation/ui/activity/TeamTaskChip.js';
import styles from '@/features/conversation/ui/activity/team-activity.module.css';

function ownerNameOf(task: TeamTaskNode, members: readonly TeamMemberView[]): string | undefined {
  const id = task.memberId;
  if (id === undefined) {
    return undefined;
  }
  /*
   * **只从名册那一份取称呼，一个字都不自己编。** 派生层保证每一把归组键都有一张卡
   * （名册上的按人名、名册外的按 `memberName` 或「未识别」那一句），所以这里查不到是
   * 构造上到不了的一档——真到了就少说这半句，**不许退回 `id`**：那一栏在解不开时就是
   * 线上那把不透明的 `assigneeRef`，印出来正是 D8 禁的那件事，也正是这一轮实测在屏幕上
   * 看到的画面。
   */
  return members.find((member) => member.id === id)?.displayName;
}

/**
 * 上游那一格在**空的时候**说哪一句。
 *
 * **「无前置工作项」是一句主动断言，不能对着一项确实有前置的工作说。** `nodesOf` 把
 * `dependsOn` 按「这棵树上解析得到」过滤（依赖图不画悬空边，那一条是对的），于是一项
 * 前置落在别的会话、或者被渲染窗口挤出去的工作，在这一格上被写成"它没有前置"——而
 * 运行时的事实是它正卡在一个前置上。**面板自己的规矩是"说不出就不编"**（成员卡在同
 * 一档退到「受阻」正是按这条办的），编反话是另一回事。
 */
function upstreamEmptyTextOf(task: TeamTaskNode): string {
  return task.unresolvedDependsOn > 0 ? '前置工作项不在本次对话记录中' : '无前置工作项';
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
       * **右半那一句只在它有内容可说时才摆，间隔点跟着它走。** 判据是「有归属**或**
       * 有前置」，不是「两边都是肯定陈述」：
       *
       *  - 上一版按后者判，于是「未分派 + 有前置」变成「尚未分派给成员 等待 t1」——
       *    两句之间只剩一个 4px 的 gap、没有分隔符（复审 finding 5c，**这一档比它修的
       *    那一档常见**）；
       *  - 而两边都没有（既没分派、又无前置）时右半确实一个字都不值当说：
       *    「尚未分派给成员 · 无前置工作项」是两句否定句架着一个分隔符，那一刻真正要
       *    传达的只有前半句。
       *
       * `data-detail-upstream` 与它的 `data-count` **两种情况下都在**：那是结构标记，
       * 不随措辞消失。
       */}
      <div className={styles.detailRow ?? ''} data-detail-owner="">
        <span className={styles.detailLabel ?? ''}>
          {owner === undefined ? '尚未分派给成员' : `归属 ${owner}`}
        </span>
        <span
          className={styles.detailRelation ?? ''}
          data-detail-upstream=""
          data-count={upstream.length}
        >
          {owner === undefined && upstream.length === 0 && task.unresolvedDependsOn === 0 ? null : (
            <>
              <span className={styles.detailLabel ?? ''} aria-hidden="true">
                ·
              </span>
              <TeamTaskRelation label="等待" empty={upstreamEmptyTextOf(task)} related={upstream} />
            </>
          )}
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
