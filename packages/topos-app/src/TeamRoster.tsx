/**
 * 成员名册：左侧一条竖树线，每位成员一张卡（`topos-team-orchestration` D7）。
 *
 * 树线不是装饰——它说的是「这几位都挂在上面那位主理人下面」，而这正是团队与"一堆在跑
 * 的东西"的区别。它由样式画（`::before` 一条竖线 + 每张卡前一枚圆点），组件这一侧
 * 一个像素都不写。
 *
 * 每张卡三行，位置在四种状态之间恒定：
 *
 * ```
 * ┌──────────────────────────────────────┐
 * │ [脸] 林澈  课题研究员  [执行中]  1/2 │  ← 他是谁、什么状态、做到几分之几
 * │      正在执行 t1                     │  ← 此刻在做什么
 * │      主理人分派  t1  t2              │  ← 一共分派了哪几项
 * └──────────────────────────────────────┘
 * ```
 *
 * **后两行只出短号，标题进 `title` 属性**（D8 第二条，见 `TeamTaskChip.tsx`）：
 * 同一屏的依赖图区就是短号与标题的对应表，卡上再各带一遍完整标题，第三行会被撑成
 * 「主理人分派 t1 性能维度分析最近三个月…」——参考图的紧凑度正是靠那个引用关系换来的。
 *
 * **没有那枚三点图标**：参考图上有，但它背后没有菜单，而一枚点了什么都不发生的按钮
 * 比少一枚更糟。
 */
import { Button } from 'antd';

import { AgentAvatar } from './AgentAvatar.js';
import { memberIdentityOf } from './agent-identity.js';
import { cx } from './cx.js';
import { TeamTaskChip } from './TeamTaskChip.js';
import type { AgentTone } from './agent-identity.js';
import type { TeamMemberActivity, TeamMemberState, TeamMemberView } from './team-activity-data.js';
import styles from './team-activity.module.css';

/**
 * 七档状态各自的说法与色调。**档位的划分与理由在 `TeamMemberState` 那份注释里**，
 * 这里只管措辞与颜色。
 *
 * 两条不合并：
 *
 *  - **`idle` 与 `settled`**：一位「已完成全部分派」与一位「一项都没分到」在屏幕上都是
 *    "这会儿不忙"，而用户要做的判断完全相反——前者说明这条链走通了，后者说明主理人还没
 *    把活分下来。参考图只有「工作中 / 待领取」两档，分不出这件事。
 *  - **`blocked` 与 `pending`**：前者会自己往前走（前置一完就就绪），后者不会
 *    （那个人正忙，或者主理人 `hold` 压着）。「未开始」对两种成因都成立，也不承诺会
 *    自动前进——三期把 `hold` 落地之后，「等待中」对被压住的那一半就是一句假话。
 *  - **`blocked` 与 `stalled`**：前者说得出在等哪一项，后者说不出（受阻的另外三种
 *    原因）。合成一档就得挑一句说，而挑「等待前置」是替运行时编一个它没说的理由。
 *  - **`stopped` 与 `settled`**：「已完成」配着右边的 `0/1` 是同一张卡上两句互相
 *    打脸的话。
 *
 * **色调与进度图例同源**：`blocked` 的暖色、`pending` 的中性灰，与那条分段进度条上
 * 同名档位逐档相同（`PHASE_STATUS` 走的也是 `taskToneOf`）。同一件事在一屏里两种颜色，
 * 色调就不再是索引。
 */
const STATE_LABELS: Readonly<Record<TeamMemberState, string>> = {
  working: '执行中',
  blocked: '等待前置',
  /*
   * **说「受阻」不说「等待前置」**：走到这一档正是因为本端说不出在等什么
   * （受阻的另外三种原因）。写「等待前置」等于替运行时编一个理由，而这一档四种成因
   * 里只有一种与前置有关。「受阻」是 `processState('blocked')` 的原词，本仓已有的说法。
   */
  stalled: '受阻',
  pending: '未开始',
  /*
   * `failed` 与 `cancelled` 合成一档，与进度图例里 `stopped` 那一格逐字相同。
   * 具体是哪一种由详情卡的状态徽章说（那里走 `processState`，分得出「失败」与
   * 「已取消」）——徽章这一格答的是"还能不能指望这一位"。
   */
  stopped: '已中止',
  settled: '已完成',
  idle: '未分派',
};

const STATE_TONES: Readonly<Record<TeamMemberState, AgentTone>> = {
  working: 'blue',
  blocked: 'amber',
  stalled: 'amber',
  pending: 'slate',
  stopped: 'rose',
  settled: 'green',
  idle: 'slate',
};

/**
 * 第二行那一句：**屏幕上只出短号，完整标题进 `title`**（D8 第二条）。
 *
 * 两句一起出而不是让调用点各拼一半：`hint` 是短号**当屏解析不了时的唯一退路**
 * （依赖图区折叠着的那一刻），拆开写必然有一处只写了可见的那半句。
 *
 * **措辞在这里，档位在派生层**——用例断的是 `data-activity-kind`，一次正常的措辞
 * 改进不该把用例改红（`rules/user-facing-copy.md` 末节）。
 */
function activityLinesOf(activity: TeamMemberActivity): { text: string; hint: string } {
  if (activity.kind === 'executing') {
    const task = activity.task;
    return { text: `正在执行 ${task.code}`, hint: `正在执行 ${task.code}「${task.title}」` };
  }
  if (activity.kind === 'awaiting') {
    const owner = activity.blockerOwner === undefined ? '' : ` · ${activity.blockerOwner}`;
    const blocker = activity.blocker;
    return {
      text: `等待 ${blocker.code}${owner}`,
      hint: `等待 ${blocker.code}「${blocker.title}」${owner}`,
    };
  }
  if (activity.kind === 'ready') {
    const task = activity.task;
    return { text: `待开始 ${task.code}`, hint: `待开始 ${task.code}「${task.title}」` };
  }
  /*
   * **不说「待开始」**：这一档是受阻，而本端说不出在等什么——说「待开始」是把一条卡住
   * 的项讲成"排着队等轮到"。只说它卡着，不编原因；到底卡在什么上，转录里那一行有。
   */
  if (activity.kind === 'stalled') {
    const task = activity.task;
    return { text: `${task.code} 受阻`, hint: `${task.code}「${task.title}」受阻` };
  }
  if (activity.kind === 'stopped') {
    const task = activity.task;
    return { text: `${task.code} 已中止`, hint: `${task.code}「${task.title}」已中止` };
  }
  const settled = activity.kind === 'settled' ? '已完成全部分派的工作项' : '尚未分派工作项';
  return { text: settled, hint: settled };
}

/**
 * 一张卡的正文。**两种形态共用**——能不能点是外层的事，卡上摆什么与它无关。
 */
function TeamMemberBody(props: { member: TeamMemberView }) {
  const member = props.member;
  // 与转录里那一位的行同一个函数、同一份输入（成员名）：两处对同一个人给出同一份身份。
  const identity = memberIdentityOf(member.id, '');
  const activity = activityLinesOf(member.activity);
  return (
    <>
      <span className={styles.memberHead ?? ''}>
        <span className={styles.memberFace ?? ''} aria-hidden="true">
          <AgentAvatar
            {...(member.avatar === undefined ? {} : { avatar: member.avatar })}
            icon={identity.icon}
            size={15}
            fill
          />
        </span>
        <span className={styles.memberName ?? ''} title={member.displayName}>
          {member.displayName}
        </span>
        {member.profession === undefined ? null : (
          <span className={styles.memberProfession ?? ''}>{member.profession}</span>
        )}
        <span
          className={styles.memberState ?? ''}
          data-tone={STATE_TONES[member.state]}
          data-member-state-badge=""
        >
          {STATE_LABELS[member.state]}
        </span>
        <span className={styles.memberCount ?? ''}>
          {member.done}/{member.total}
        </span>
      </span>
      <span
        className={styles.memberActivity ?? ''}
        data-member-activity=""
        data-activity-kind={member.activity.kind}
        /* 短号当屏解析不了时的退路（依赖图区折叠着的那一刻），见 `activityLinesOf`。 */
        title={activity.hint}
      >
        {activity.text}
      </span>
      {member.assigned.length === 0 ? null : (
        <span className={styles.memberAssigned ?? ''}>
          <span className={styles.memberAssignedLabel ?? ''}>主理人分派</span>
          {member.assigned.map((task) => (
            <TeamTaskChip
              key={task.workId}
              code={task.code}
              title={task.title}
              tone={task.tone}
              phase={task.phase}
            />
          ))}
        </span>
      )}
    </>
  );
}

/**
 * 一位成员一张卡。**能不能点，看它有没有一个滚得到的锚点**（评审 finding 4）。
 *
 * 此前一律渲染成 `<Button>`，而一位「未分派」的成员根本没有 `anchorRowId`——点它
 * DOM 一动不动、连那条"定位不到"的提示都不出。**那正是这份实现拿来砍掉参考图两枚
 * 按钮的理由**（「摆一枚点了什么都不发生的按钮比少一枚更糟」），不能自己造一批。
 *
 * 没有锚点就渲染成非交互元素，与「没有工作项时不摆详情卡」同一条判据：**这一刻确实
 * 没有那个动作**，做成按钮是在承诺一件做不到的事。`data-member-interactive` 把这个
 * 判断摆到 DOM 上，用例据此断得住。
 */
function TeamMemberCard(props: { member: TeamMemberView; onNavigate: (rowId: string) => void }) {
  const member = props.member;
  const identity = memberIdentityOf(member.id, '');
  const anchor = member.anchorRowId;
  const marks = {
    'data-team-member': member.id,
    'data-member-state': member.state,
    'data-member-known': member.known ? 'true' : 'false',
    'data-member-done': member.done,
    'data-member-total': member.total,
    'data-tone': identity.tone,
  };
  return (
    <li className={styles.memberItem ?? ''}>
      <span className={styles.branchDot ?? ''} data-tone={identity.tone} aria-hidden="true" />
      {anchor === undefined ? (
        <div
          className={cx(styles.member, styles.memberStatic)}
          {...marks}
          data-member-interactive="false"
        >
          <TeamMemberBody member={member} />
        </div>
      ) : (
        <Button
          type="text"
          className={styles.member ?? ''}
          {...marks}
          data-member-interactive="true"
          onClick={() => props.onNavigate(anchor)}
        >
          <TeamMemberBody member={member} />
        </Button>
      )}
    </li>
  );
}

export function TeamRoster(props: {
  members: readonly TeamMemberView[];
  open: boolean;
  onToggle: () => void;
  onNavigate: (rowId: string) => void;
}) {
  return (
    <section className={styles.section ?? ''} data-team-roster="">
      <div className={styles.sectionHead ?? ''}>
        <span className={styles.sectionLabel ?? ''}>成员 {props.members.length}</span>
        <Button
          type="text"
          size="small"
          className={styles.textButton ?? ''}
          data-roster-toggle=""
          onClick={props.onToggle}
        >
          {props.open ? '收起' : '展开'}
        </Button>
      </div>
      {props.open ? (
        <ul className={styles.branch ?? ''}>
          {props.members.map((member) => (
            <TeamMemberCard key={member.id} member={member} onNavigate={props.onNavigate} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}
