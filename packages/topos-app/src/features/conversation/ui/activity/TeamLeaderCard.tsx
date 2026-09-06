/**
 * 主理人卡：面板上视觉最重的一块（`topos-team-orchestration` D7）。
 *
 * **称呼是「主理人」不是「队长」**。这个词在本仓有唯一真相源——`SummonDetail.tsx`
 * 名单上那枚徽章、`summon-catalog.ts` 的 `rosterOf` 全都这么叫。参考图写的是「队长」，
 * 照抄等于在同一个产品里给同一个角色起两个名字，而用户没有第三处能问出哪个是对的
 * （`rules/user-facing-copy.md`）。
 *
 * 三行分工：
 *
 *  1. **他是谁**——「主理人」+ 人名，右侧一枚「N 位执行中」；
 *  2. **他负责什么**——一句不随数据变的职责短语；
 *  3. **他此刻做到哪儿**——「已将 N 项工作项分派给 M 位成员」，**按真实数据派生**。
 *
 * 第 3 行为什么不写「已派发 3 项任务」：术语表里 `work` 的正式名称是「工作项」，
 * 「派发」在这个产品里也不是动词表上的词（「分派」是）。
 */
import type { TeamLeaderView } from '@/features/conversation/model/activity/team-activity-data.js';
import styles from '@/features/conversation/ui/activity/team-activity.module.css';
import { memberIdentityOf } from '@/shared/lib/agent-identity.js';
import { AgentAvatar } from '@/shared/ui/AgentAvatar.js';

/**
 * 主理人的职责短语。**常量，不是派生**——它说的是这个角色在这个产品里干什么，
 * 与这一轮跑了什么无关。三个词对应团队那三件事：把目标拆成工作项、把工作项分派给
 * 成员、把成员的结论收回来。
 */
const LEADER_DUTY = '拆解 · 分派 · 汇总';

function summaryOf(leader: TeamLeaderView): string {
  if (leader.assigned === 0) {
    return '尚未分派工作项';
  }
  return `已将 ${leader.assigned} 项工作项分派给 ${leader.assignees} 位成员`;
}

export function TeamLeaderCard(props: { leader: TeamLeaderView }) {
  const leader = props.leader;
  /*
   * 色调与图标走 `memberIdentityOf`——与转录里那一位的行同一个函数、同一份输入
   * （成员名），面板与转录因此对同一个人给出同一份身份。这里没有专家名可用
   * （名册只给人名与职业），空串会落到 `expertIdentityOf` 的兜底图标，那正是要的。
   */
  const identity = memberIdentityOf(leader.id, '');
  return (
    <div
      className={styles.leader ?? ''}
      data-team-leader=""
      data-leader-assigned={leader.assigned}
      data-leader-assignees={leader.assignees}
      data-leader-working={leader.working}
      data-tone={identity.tone}
    >
      <span className={styles.leaderFace ?? ''} aria-hidden="true">
        <AgentAvatar
          {...(leader.avatar === undefined ? {} : { avatar: leader.avatar })}
          icon={identity.icon}
          size={18}
          fill
        />
      </span>
      <span className={styles.leaderText ?? ''}>
        <span className={styles.leaderTitleRow ?? ''}>
          <span className={styles.leaderRole ?? ''}>主理人</span>
          <span className={styles.leaderName ?? ''} title={leader.displayName}>
            {leader.displayName}
          </span>
          <span className={styles.leaderDuty ?? ''}>{LEADER_DUTY}</span>
        </span>
        <span className={styles.leaderSummary ?? ''} data-leader-summary="">
          {summaryOf(leader)}
        </span>
      </span>
      {leader.working === 0 ? null : (
        <span className={styles.leaderStatus ?? ''} data-leader-status="" data-tone="blue">
          {leader.working} 位执行中
        </span>
      )}
    </div>
  );
}
