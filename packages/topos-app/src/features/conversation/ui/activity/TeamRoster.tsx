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

import type {
  TeamMemberActivity,
  TeamMemberState,
  TeamMemberView,
} from '@/features/conversation/model/activity/team-activity-data.js';
import { TeamTaskChip } from '@/features/conversation/ui/activity/TeamTaskChip.js';
import styles from '@/features/conversation/ui/activity/team-activity.module.css';
import type { AgentTone } from '@/shared/lib/agent-identity.js';
import { memberIdentityOf } from '@/shared/lib/agent-identity.js';
import { cx } from '@/shared/lib/cx.js';
import { mentionPlainText } from '@/shared/lib/mention.js';
import { blockedReasonLabelOf } from '@/shared/lib/process-names.js';
import { AgentAvatar } from '@/shared/ui/AgentAvatar.js';

/**
 * 八档状态各自的说法与色调。**档位的划分与理由在 `TeamMemberState` 那份注释里**，
 * 这里只管措辞与颜色。
 *
 * 几条不合并：
 *
 *  - **`idle` 与 `settled`**：一位「已完成全部分派」与一位「一项都没分到」在屏幕上都是
 *    "这会儿不忙"，而用户要做的判断完全相反——前者说明这条链走通了，后者说明主理人还没
 *    把活分下来。参考图只有「工作中 / 待领取」两档，分不出这件事。
 *  - **`blocked` 与 `pending`**：前者会自己往前走（前置一完就就绪），后者不会
 *    （那个人正忙，或者主理人 `hold` 压着）。「未开始」对两种成因都成立，也不承诺会
 *    自动前进——三期把 `hold` 落地之后，「等待中」对被压住的那一半就是一句假话。
 *  - **`blocked` 与 `stalled`**：前者说得出卡在哪一项上，后者说不出（受阻的另外三种
 *    原因）。合成一档就得挑一句说，而挑「等待前置」是替运行时编一个它没说的理由。
 *    **两者都说得出"在等什么"**（`blockedKind`），区别只在"卡在哪一项"。
 *  - **`blocked` 与 `stranded`**：前者会自己往前走，后者的前置已经终结、永远不会。
 *    合成一档等于让用户对着一条死链一直等下去。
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
   * **前置已中止**：这一档与上一档的区别不是粒度，是**会不会自己往前走**。
   * 「等待前置」那一档的正当性逐字写着"前置一 `done` 它就就绪"；前置终结之后这句话
   * 不成立（`plugin-work` 的判据是 `done` 不是"终态"），唯一出路是对前置提交一次
   * `work_waive awaiting-dependency`。用「等待前置」说它，用户就一直等下去。
   */
  stranded: '前置已中止',
  /*
   * **说「受阻」不说「等待前置」**：走到这一档正是因为本端说不出卡在**哪一项**上
   * （受阻的另外三种原因）。写「等待前置」等于替运行时编一个理由，而这一档四种成因
   * 里只有一种与前置有关。「受阻」是 `processState('blocked')` 的原词，本仓已有的说法。
   *
   * **徽章这一格仍然只说「受阻」**：它答的是"还能不能指望这一位"，四种成因下答案相同；
   * 具体在等什么由第二行说（`activityLinesOf` 走 `blockedReasonLabelOf`），那一行才是
   * 逐项的。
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
  /*
   * **与 `stopped` 同色，不与 `blocked` 同色**：这一项的前置已经终结，它自己也就
   * 走不下去了——色调答的是"还能不能指望这条链"，而这一档的答案与「已中止」相同。
   */
  stranded: 'rose',
  stalled: 'amber',
  pending: 'slate',
  stopped: 'rose',
  settled: 'green',
  idle: 'slate',
};

/**
 * 前置已中止那一档的下一步。**唯一一条**：前置不 `done`，后继就永远不放行
 * （`plugin-work` 的判据是 `done` 不是"终态"），只有豁免那条依赖才解得开。
 */
const STRANDED_NEXT_STEP = '请在对话中要求主理人豁免这条依赖，或重新安排该工作项。';

/**
 * 等用户拍板那一档的下一步。**四种受阻里唯一一种必须人动手的**，因此只有它带这一句
 * ——其余三种（等审批、等依赖、等配额）此刻没有一个由用户直接执行的动作，编一句
 * 「请到某处查看」比少说一句更糟。
 */
const AWAITING_USER_NEXT_STEP = '请在对话中回复，该工作项才会继续。';

/**
 * 「等你回复」那一句该不该跟在这一档后面。
 *
 * **一处判据、三个调用点**：`awaiting` / `stranded` / `stalled` 三档都可能带着
 * `awaiting-user`，而此前只有 `stalled` 那一档问了这件事。后果是实测的：一项**既写着
 * `dependsOn`、又被运行时标成 `awaiting-user`** 的工作，`activityOf` 先命中「等前置」
 * 那一档，整块面板于是只说得出「等待前置」——四种受阻里唯一一种必须人动手的那一种，
 * 唯一一句可执行的下一步就此消失。
 *
 * **`stranded` 不在调用点里，那是有意的**：那一档的前置已经终结，用户回一句话它照样
 * 不会往前走（`plugin-work` 的放行判据是 `done` 不是"终态"），唯一出路是豁免那条依赖
 * ——`STRANDED_NEXT_STEP` 说的就是它。在那儿再补一句"回复即可继续"是编一个假出口。
 */
function awaitingUserStepOf(blockedKind: string | undefined): string {
  return blockedKind === 'awaiting-user' ? `；${AWAITING_USER_NEXT_STEP}` : '';
}

/**
 * 这一档带没带运行时报的受阻成因。**三个 `kind` 都可能带**，`'blockedKind' in activity`
 * 而不是把它们逐个列一遍——列一遍的那份表会在下一次新增档位时静默漏掉一档。
 */
function blockedKindOf(activity: TeamMemberActivity): string | undefined {
  return 'blockedKind' in activity ? activity.blockedKind : undefined;
}

/**
 * 工作项标题进这几句 `hint` 之前先收成人话。
 *
 * 那几句最终落在 `title` 属性上——**只吃字符串的口子**，画不出芯片。工作项的标题来自
 * 用户那句话，里面本来就可能挂着 `@skill{…}` / `@expert{…}`，原样摆出去就是把内部记法
 * 抛给用户（`rules/user-facing-copy.md` 禁令一），而读屏软件会把那串花括号逐字念出来。
 */
function titleOf(task: { readonly title: string }): string {
  return mentionPlainText(task.title);
}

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
    return { text: `正在执行 ${task.code}`, hint: `正在执行 ${task.code}「${titleOf(task)}」` };
  }
  if (activity.kind === 'awaiting') {
    const owner = activity.blockerOwner === undefined ? '' : ` · ${activity.blockerOwner}`;
    const blocker = activity.blocker;
    /*
     * **「等前置」与「等你回复」不是互斥的两件事**，一项可以同时是两者——而此前这一档
     * 一个字都不提后者，那句唯一可执行的下一步就此消失。它进 `title` 而不是正文：
     * 正文那一行要在一屏名册里保持一行高（与 `stranded` 同一条处置）。
     */
    return {
      text: `等待 ${blocker.code}${owner}`,
      hint: `等待 ${blocker.code}「${titleOf(blocker)}」${owner}${awaitingUserStepOf(activity.blockedKind)}`,
    };
  }
  if (activity.kind === 'stranded') {
    const owner = activity.blockerOwner === undefined ? '' : ` · ${activity.blockerOwner}`;
    const blocker = activity.blocker;
    /*
     * **第三段指得到、点得着**（`rules/user-facing-copy.md`）：这一档屏幕上没有第二处
     * 说得出下一步，而下一步确实存在且唯一——对那条前置提交一次豁免，否则这一项永远
     * 不会开始。它进 `title` 而不是正文：正文那一行要在一屏名册里保持一行高。
     */
    return {
      text: `前置 ${blocker.code} 已中止${owner}`,
      hint: `前置 ${blocker.code}「${titleOf(blocker)}」已中止${owner}；${STRANDED_NEXT_STEP}`,
    };
  }
  if (activity.kind === 'ready') {
    const task = activity.task;
    /*
     * **不说「待开始」**：徽章那一格上一轮从「等待中」改成「未开始」，理由是要一个
     * **不承诺会自动前进**的词（被 `hold` 压住的那一半永远不会自己动）。而「待开始」
     * 里的「待」照样在承诺它排着队等轮到——同一张卡上徽章躲开的承诺，第二行又给了。
     * 两处用同一个词。
     */
    return { text: `${task.code} 未开始`, hint: `${task.code}「${titleOf(task)}」未开始` };
  }
  /*
   * **不说「待开始」**：这一档是受阻，而本端说不出卡在哪一项上——说「待开始」是把一条
   * 卡住的项讲成"排着队等轮到"。
   *
   * **但"在等什么"要说**：`blockedKind` 协议次版本 8 就在线上，这一轮取了回来。此前这
   * 一行对四种成因逐字同形，于是「它在等你」（`awaiting-user`，四种里唯一一种必须人
   * 动手的）与「它在等配额」在屏幕上分不开，一句可执行的下一步都没有。词表**复用
   * `process-names.ts` 那一份**（清单卡的受阻标签走的也是它），不新建第二份。
   * 运行时没给成因时才退回「受阻」——说不出的仍然不编。
   */
  if (activity.kind === 'stalled') {
    const task = activity.task;
    const label = blockedReasonLabelOf(activity.blockedKind) ?? '受阻';
    const step = awaitingUserStepOf(activity.blockedKind);
    return {
      text: `${task.code} ${label}`,
      hint: `${task.code}「${titleOf(task)}」${label}${step}`,
    };
  }
  if (activity.kind === 'stopped') {
    const task = activity.task;
    return { text: `${task.code} 已中止`, hint: `${task.code}「${titleOf(task)}」已中止` };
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
        /*
         * 受阻成因摆到 DOM 上，用例据此断得住"四种成因不再同形"而**一个字都不断**
         * （`topos/no-presentation-assertion`）。没有成因时 React 干脆不写这个属性
         * ——"运行时没说"与"运行时说了某一档"因此在 DOM 上也分得开。
         *
         * **三档都摆，不只是 `stalled`。** 此前只有那一档摆，于是一项**既等前置、又被
         * 运行时标成 `awaiting-user`** 的工作，成因在屏幕上与在这个属性上一起消失——
         * 而那正是"唯一一句可执行的下一步不见了"那条缺陷在 DOM 上的样子。
         */
        {...(blockedKindOf(member.activity) === undefined
          ? {}
          : { 'data-blocked-kind': blockedKindOf(member.activity) })}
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
 * 此前一律渲染成 `<Button>`，而一位「未分派」的成员一个锚点候选都没有——点它
 * DOM 一动不动、连那条"定位不到"的提示都不出。**那正是这份实现拿来砍掉参考图两枚
 * 按钮的理由**（「摆一枚点了什么都不发生的按钮比少一枚更糟」），不能自己造一批。
 *
 * 没有锚点就渲染成非交互元素，与「没有工作项时不摆详情卡」同一条判据：**这一刻确实
 * 没有那个动作**，做成按钮是在承诺一件做不到的事。`data-member-interactive` 把这个
 * 判断摆到 DOM 上，用例据此断得住。
 */
function TeamMemberCard(props: {
  member: TeamMemberView;
  onNavigate: (rowIds: readonly string[]) => void;
}) {
  const member = props.member;
  const identity = memberIdentityOf(member.id, '');
  const anchors = member.anchorRowIds;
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
      {anchors.length === 0 ? (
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
          onClick={() => props.onNavigate(anchors)}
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
  onNavigate: (rowIds: readonly string[]) => void;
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
