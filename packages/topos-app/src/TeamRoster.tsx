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
 * ┌──────────────────────────────────────────┐
 * │ [脸] 林澈  课题研究员      [执行中]  1/2 │  ← 他是谁、什么状态、做到几分之几
 * │      正在执行 t1「收集竞品端点」          │  ← 此刻在做什么
 * │      主理人分派  t1「…」 t2「…」          │  ← 一共分派了哪几项
 * └──────────────────────────────────────────┘
 * ```
 *
 * **第二行的短号一律带标题**（D8，见 `TeamTaskChip.tsx`）。**没有那枚三点图标**：
 * 参考图上有，但它背后没有菜单，而一枚点了什么都不发生的按钮比少一枚更糟。
 */
import { Button } from 'antd';

import { AgentAvatar } from './AgentAvatar.js';
import { memberIdentityOf } from './agent-identity.js';
import { TeamTaskChip } from './TeamTaskChip.js';
import type { AgentTone } from './agent-identity.js';
import type { TeamMemberActivity, TeamMemberState, TeamMemberView } from './team-activity-data.js';
import styles from './team-activity.module.css';

/**
 * 四档状态各自的说法与色调。
 *
 * **`idle` 与 `settled` 不能合成一档**：一位「已完成全部分派」与一位「一项都没分到」
 * 在屏幕上都是"这会儿不忙"，而用户要做的判断完全相反——前者说明这条链走通了，
 * 后者说明主理人还没把活分下来。参考图只有「工作中 / 待领取」两档，分不出这件事。
 */
const STATE_LABELS: Readonly<Record<TeamMemberState, string>> = {
  working: '执行中',
  waiting: '等待中',
  settled: '已完成',
  idle: '未分派',
};

const STATE_TONES: Readonly<Record<TeamMemberState, AgentTone>> = {
  working: 'blue',
  waiting: 'amber',
  settled: 'green',
  idle: 'slate',
};

/**
 * 第二行那一句。**措辞在这里，档位在派生层**——用例断的是 `data-activity-kind`，
 * 一次正常的措辞改进不该把用例改红（`rules/user-facing-copy.md` 末节）。
 */
function activityTextOf(activity: TeamMemberActivity): string {
  if (activity.kind === 'executing') {
    return `正在执行 ${activity.task.code}「${activity.task.title}」`;
  }
  if (activity.kind === 'awaiting') {
    const owner = activity.blockerOwner === undefined ? '' : ` · ${activity.blockerOwner}`;
    return `等待 ${activity.blocker.code}「${activity.blocker.title}」${owner}`;
  }
  if (activity.kind === 'ready') {
    return `待开始 ${activity.task.code}「${activity.task.title}」`;
  }
  if (activity.kind === 'settled') {
    return '已完成全部分派的工作项';
  }
  return '尚未分派工作项';
}

function TeamMemberCard(props: { member: TeamMemberView; onNavigate: (rowId?: string) => void }) {
  const member = props.member;
  // 与转录里那一位的行同一个函数、同一份输入（成员名）：两处对同一个人给出同一份身份。
  const identity = memberIdentityOf(member.id, '');
  return (
    <li className={styles.memberItem ?? ''}>
      <span className={styles.branchDot ?? ''} data-tone={identity.tone} aria-hidden="true" />
      <Button
        type="text"
        className={styles.member ?? ''}
        data-team-member={member.id}
        data-member-state={member.state}
        data-member-known={member.known ? 'true' : 'false'}
        data-member-done={member.done}
        data-member-total={member.total}
        data-tone={identity.tone}
        onClick={() => props.onNavigate(member.anchorRowId)}
      >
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
        >
          {activityTextOf(member.activity)}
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
      </Button>
    </li>
  );
}

export function TeamRoster(props: {
  members: readonly TeamMemberView[];
  open: boolean;
  onToggle: () => void;
  onNavigate: (rowId?: string) => void;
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
