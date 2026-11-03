import { useMemo } from 'react';

import { AgentAvatar } from '@topos/ui/shared/ui/AgentAvatar.js';
import { MarkdownBody } from '@topos/ui/shared/ui/MarkdownBody.js';

import { runtimeIconOf, TeamMemberCard } from './MemberCard.js';
import {
  signerIdentityOf,
  unreadCountOf,
  type BoardEntry,
  type CardBoard,
  type TeamMemberRow,
} from './model.js';
import styles from './member-board.module.css';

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
 * （`control/rules/ux-design-principles.md` §4.1，裁决见 `design.md` D13）。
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
  ownedWorkItems: ReadonlySet<string>,
): readonly (readonly [string, readonly BoardEntry[]])[] {
  const owned =
    ownedWorkItems.size > 0 ? ownedWorkItems : new Set(members.map((member) => member.workItemId));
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
  /** 这一组成员卡（平台按转录顺序推来的那一组快照）。 */
  members: readonly (TeamMemberRow & { readonly revealKey?: string })[];
  /** 黑板：记录、游标与这条会话里有卡的工作项（留言区据此判哪些已在某张卡上说过）。 */
  board: CardBoard;
  collapsed?: Readonly<Record<string, boolean>> | undefined;
  onCollapseChange?: ((id: string, collapsed: boolean) => void) | undefined;
}) {
  const { members } = props;
  const groups = useMemo(
    () => groupsOf(props.board.entries, members, props.board.owned),
    [props.board.entries, members, props.board.owned],
  );
  const shown = groups.flatMap(([, entries]) => entries);
  /*
   * **未读，不是累计条数**（`topos-team-orchestration` D3）。两个数今天都只是机检把手，屏幕上一个字
   * 都没有；数的是**这张卡上摆着的那些**，不是整块板。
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
            revealKey={member.revealKey}
            {...(props.collapsed === undefined
              ? {}
              : { collapsed: props.collapsed[member.id] ?? false })}
            onCollapseChange={props.onCollapseChange}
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
