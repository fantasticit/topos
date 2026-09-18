import { useMemo, type ReactNode } from 'react';
import { useStableArray } from '@/shared/lib/use-stable-array.js';

import {
  unreadCountOf,
  type BoardEntry,
  type TeamBoardData,
} from '@/features/conversation/model/activity/team-board-data.js';
import {
  membersOf,
  signerIdentityOf,
  type TeamMemberRow,
} from '@/features/conversation/model/activity/team-experts.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import styles from '@/features/conversation/ui/activity/team-board.module.css';
import type { MemberTurn } from '@/features/conversation/model/transcript/member-turns.js';
import {
  runtimeIconOf,
  TeamMemberCard,
} from '@/features/conversation/ui/activity/TeamMemberCard.js';
import { AgentAvatar } from '@/shared/ui/AgentAvatar.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';

/*
 * 数据形状住在 `team-board-data.ts`，**这里只再导出一次**：调用点分两类，一类要画它、
 * 一类只要认它的形状，而后者不该为此把整条组件链拖进自己的模块图（见那份文件的说明）。
 * 已经从这里取的地方不必跟着改导入。
 */
export { emptyBoard } from '@/features/conversation/model/activity/team-board-data.js';
export type {
  BoardEntry,
  TeamBoardData,
} from '@/features/conversation/model/activity/team-board-data.js';

/**
 * 一组留言的**抬头**。
 *
 * 主题在协议里就是那条工作项的标识（`composition/member.ts` 的 `postToBoard`），
 * 它是写给模型看的不透明串——直接摆出来就是这个仓库反复踩的那个毛病。所以先拿
 * 名册把它换成写下这条的**成员名**；换不出来的（团长自己起的主题）**原样显示**，
 * 那时它本来就是一句人话。
 */
function topicLabelOf(topic: string, members: readonly TeamMemberRow[]): string {
  const workItemId = workItemOfTopic(topic);
  return members.find((member) => member.workItemId === workItemId)?.member ?? topic;
}

/**
 * 主题里那条工作项的标识：**剥掉 `#` 之后的后缀**。
 *
 * 今天只有一种后缀（改派过的结论带 `#superseded`），但判据写成"剥掉 `#` 之后的"而不是
 * "去掉这个特定后缀"——下一种后缀长出来时，这里不必跟着改，而漏改的后果是把一串
 * 工作项标识摆到屏幕上。
 */
function workItemOfTopic(topic: string): string {
  const at = topic.indexOf('#');
  return at === -1 ? topic : topic.slice(0, at);
}

function EntryGroup(props: {
  topic: string;
  entries: readonly BoardEntry[];
  members: readonly TeamMemberRow[];
}) {
  return (
    <section className={styles.topicGroup} data-board-topic={props.topic}>
      <p className={styles.topicHead}>{topicLabelOf(props.topic, props.members)}</p>
      {props.entries.map((entry) => (
        <EntryCard key={entry.seq} entry={entry} members={props.members} />
      ))}
    </section>
  );
}

function EntryCard(props: { entry: BoardEntry; members: readonly TeamMemberRow[] }) {
  const { entry, members } = props;
  const signer = signerIdentityOf(entry.by, members);
  const member = members.find((one) => one.member === entry.by);
  return (
    <article
      data-entry-seq={String(entry.seq)}
      data-entry-at={String(entry.at)}
      data-entry-by={entry.by}
      data-tone={signer.tone}
      className={styles.entry}
    >
      <p className={styles.meta}>
        <span className={styles.expertFace} aria-hidden="true">
          <AgentAvatar
            {...(member === undefined ? {} : { agent: member.expert })}
            icon={signer.icon}
            fallback={member === undefined ? undefined : runtimeIconOf(member)}
            size={15}
            fill
          />
        </span>
        <span className={styles.expertName}>{signer.label}</span>
      </p>
      <div className={styles.content} data-selectable>
        <MarkdownBody text={entry.content} live={false} />
      </div>
    </article>
  );
}

/**
 * 这块板上**还没有别处说过**的留言，按主题归组，组内按 seq 递增。
 *
 * ## 判据是"不属于名册里任何一位"，这与从前正相反
 *
 * 从前这里只画属于名册那几位的主题（`owned.has(topic)`）。而成员的结论此刻就在他自己
 * 那张卡上（`member.report` 的 `summary` 覆盖了 `preview`）——同一段文字一屏两份
 * （`rules/ux-design-principles.md` §4.1，裁决见 `design.md` D13）。
 *
 * 所以反过来：成员自己的结论留在成员卡里那一份，这里只收**没有人认领的那些主题**
 * （团长自己起的、成员名对不上的）。**不是各删一半**——那样两边都残缺。
 *
 * **团长自己 `blackboard_write` 写下的那些现在恰恰是这里唯一会画的一类**——判据反过来
 * 之后就是它们。（此处原本写着"仍然不在这里"，那是反转之前的事实，独立评审点名。）
 * 它们在转录里另有一行工具卡，说的是"这一刻他写了一条"；这里说的是"板上现在有什么"。
 */
function groupsOf(
  entries: readonly BoardEntry[],
  members: readonly TeamMemberRow[],
  ownedWorkItems: ReadonlySet<string> | undefined,
): readonly (readonly [string, readonly BoardEntry[]])[] {
  const owned =
    ownedWorkItems ??
    new Set(
      members.flatMap((member) => (member.workItemId === undefined ? [] : [member.workItemId])),
    );
  const grouped = new Map<string, BoardEntry[]>();
  for (const entry of [...entries].sort((left, right) => left.seq - right.seq)) {
    /*
     * **比的是剥掉后缀之后的工作项标识。**
     *
     * 改派过的成员结论上板时主题是 `<工作项>#superseded`（`plugin-team` 的
     * `SUPERSEDED_TOPIC_SUFFIX`）。照原样比的话它不在"有主"集合里，于是被判成无主、
     * 画了出来，而 `topicLabelOf` 又解不出人名——屏幕上就是一串裸的工作项标识
     * （独立评审实测到的正是这一幕）。§5.1 说那是一个字符都不许出现的东西。
     */
    if (owned.has(workItemOfTopic(entry.topic))) {
      continue;
    }
    const bucket = grouped.get(entry.topic);
    if (bucket === undefined) {
      grouped.set(entry.topic, [entry]);
    } else {
      bucket.push(entry);
    }
  }
  return [...grouped.entries()];
}

/**
 * 转录里的**团队黑板卡**。一次派活一张。
 *
 * ## 为什么在对话流里，而不是抽屉里
 *
 * 黑板是**运行时**产物（这次派了谁、各自到哪一步、谁得出了什么结论），它属于产生它
 * 的那一轮；而连接器页那排页签是**工作区级的静态目录**（技能、专家、插件、团队清单）。
 * 混在一起的后果实测过：用户派完一队人，对话流里什么都没有，要看得切页面翻抽屉。
 *
 * ## 为什么派发那一刻就画
 *
 * 成员的结论按设计要到**收场**才追加上黑板（`prompts/35-team.md`）。等留言才画卡，
 * 派出去到第一个人收场之间整段时间屏幕上是空的——而那正是用户最想知道"人都在哪"
 * 的时候。所以名册是卡片的第一等内容，留言随各人收场往下半截追加。
 *
 * ## 不折叠
 *
 * 名册就是"谁在替我干活"，收起来等于把这张卡唯一的用处收掉。真要细看某一位干了
 * 什么，那是他自己那条工作项与结论的事。
 */
export function TeamBoard(props: {
  rows: readonly GuiRow[];
  board: TeamBoardData;
  /**
   * 各位成员被从顶层摘下来的执行流（`design.md` D10）。按成员名取——协议刻意不发第三个
   * 标识，成员名就是这次执行的键（`transcript-member.ts` 开头那段）。
   */
  memberTurns?: ReadonlyMap<string, MemberTurn> | undefined;
  /**
   * **整条转录里有主的工作项**。留言区据此判断哪些留言还没有别处说过（D13）——
   * 不给就退回本卡自己的名册，那时另一拨人的主题会被当成无主的画出来。
   */
  ownedWorkItems?: ReadonlySet<string> | undefined;
  /** 导轨那一批行怎么画。**由转录递进来**，两边一套画法（见 `AppTranscript` 的 `groupNode`）。 */
  renderTrail?: ((rows: readonly GuiRow[]) => ReactNode) | undefined;
}) {
  /*
   * **按内容记住，不按数组身份。** 转录每帧重新分块，交进来的行数组每帧都是新造的，
   * 哪怕里面一行都没变；历史里每一块黑板因此每帧都把整块留言重排一遍。
   */
  const rows = useStableArray(props.rows);
  const members = useMemo(() => membersOf(rows), [rows]);
  const groups = useMemo(
    () => groupsOf(props.board.entries, members, props.ownedWorkItems),
    [props.board.entries, members, props.ownedWorkItems],
  );
  const shown = groups.flatMap(([, entries]) => entries);
  /*
   * **未读，不是累计条数**（`topos-team-orchestration` D3）。累计条数说"这队人一共交了
   * 多少"，未读说"还有多少没看"——只有后者会**回落**，而回落正是这一格从前空着的理由
   * （只增不减的计数器答不了「现在该做什么」）。
   *
   * **两个数今天都只是机检把手，屏幕上一个字都没有**：下面那两个 `data-board-*` 没有
   * 任何一处被渲染成文字（本组件不画它们，`team-board.module.css` 里一个 `attr()` 都
   * 没有）。它们各自钉住一层判据；把未读接上界面是二期的活。**别照着这段话去屏幕上找
   * 那两个数字**。
   *
   * 数的是**这张卡上摆着的那些**，不是整块板：一次会话可以派好几拨人，每拨各有各的
   * 一张卡，拿整块板的账去填每一张只会让同一个数字重复出现在几处而各自都不对。
   */
  const unread = unreadCountOf(shown, props.board.cursor);
  return (
    <section
      className={styles.board}
      data-team-board=""
      data-board-members={String(members.length)}
    >
      <div className={styles.roster} data-member-roster="">
        {members.map((member) => (
          <TeamMemberCard
            key={member.id}
            member={member}
            {...(props.memberTurns?.get(member.member) === undefined
              ? {}
              : { turn: props.memberTurns.get(member.member) })}
            {...(props.renderTrail === undefined ? {} : { renderTrail: props.renderTrail })}
          />
        ))}
      </div>
      {/*
       * 留言那半截**总是在场**（哪怕是 0 条）：一块"还没有人收场"的空板与"这个团队
       * 压根没有黑板"在屏幕上必须分得开，而名册就是分开它们的那句话。
       */}
      <div
        className={styles.entries}
        data-board-entries={String(shown.length)}
        data-board-unread={String(unread)}
      >
        {groups.map(([topic, entries]) => (
          <EntryGroup key={topic} topic={topic} entries={entries} members={members} />
        ))}
      </div>
    </section>
  );
}
