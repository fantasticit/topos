import { AgentIcon } from './AgentIcon.js';
import { expertIdentityOf, memberIdentityOf } from './agent-identity.js';
import { PROCESS_KIND_LABELS, processState } from './process-names.js';
import { membersOf, signerIdentityOf, type TeamMemberRow } from './team-experts.js';
import type { BoardEntry, TeamBoardData } from './team-board-data.js';
import type { GuiRow } from './transcript-model.js';
import styles from './team-board.module.css';

/*
 * 数据形状住在 `team-board-data.ts`，**这里只再导出一次**：调用点分两类，一类要画它、
 * 一类只要认它的形状，而后者不该为此把整条组件链拖进自己的模块图（见那份文件的说明）。
 * 已经从这里取的地方不必跟着改导入。
 */
export { emptyBoard } from './team-board-data.js';
export type { BoardEntry, TeamBoardData } from './team-board-data.js';

/**
 * 名册那一格上写什么。
 *
 * **名字空掉时不许画一张只有图标的空卡**——续传时可能只收到状态帧（那一帧按协议
 * 不带名字），此前那种情况下名册上是一张什么都没有的卡片，比不画还糟：用户看到
 * 一个方块，说不出它是谁、也说不出它是什么。退路与转录那边同一份词
 * （`PROCESS_KIND_LABELS`），且**绝不退到不透明标识**。
 */
function rosterName(name: string): string {
  return name.trim() === '' ? (PROCESS_KIND_LABELS.member ?? '') : name;
}

/**
 * 一位成员现在是什么样。
 *
 * 状态既进 `data-member-status`（样式与判据都认它），也翻成一句人话摆出来——
 * 跑砸的、被叫停的必须与"还在跑"长得不一样，那正是用户此前撞到的
 * 「忙活半天没成，界面上没有任何一句话」。
 */
function MemberCard(props: { member: TeamMemberRow }) {
  const { member } = props;
  return (
    <article
      className={styles.expert}
      data-member-name={member.member}
      data-member-expert={member.expert}
      data-member-status={member.status}
      data-tone={memberIdentityOf(member.member, member.expert).tone}
    >
      <p className={styles.meta}>
        <span className={styles.expertFace} aria-hidden="true">
          <AgentIcon icon={memberIdentityOf(member.member, member.expert).icon} size={15} />
        </span>
        {/* 名字是成员自己的；专家是"用的是谁的本事"，两个都要。 */}
        <span className={styles.expertName} data-roster-name="">
          {rosterName(member.member)}
        </span>
        <span className={styles.expertRole}>{expertIdentityOf(member.expert).label}</span>
        <span className={styles.topicTag}>{processState(member.status)}</span>
      </p>
      <p className={styles.content}>{member.task}</p>
    </article>
  );
}

/**
 * 一组留言的**抬头**。
 *
 * 主题在协议里就是那条工作项的标识（`composition/member.ts` 的 `postToBoard`），
 * 它是写给模型看的不透明串——直接摆出来就是这个仓库反复踩的那个毛病。所以先拿
 * 名册把它换成写下这条的**成员名**；换不出来的（团长自己起的主题）**原样显示**，
 * 那时它本来就是一句人话。
 */
function topicLabelOf(topic: string, members: readonly TeamMemberRow[]): string {
  return members.find((member) => member.workItemId === topic)?.member ?? topic;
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
        <article
          key={entry.seq}
          data-entry-seq={String(entry.seq)}
          data-entry-at={String(entry.at)}
          data-entry-by={entry.by}
          data-tone={signerIdentityOf(entry.by, props.members).tone}
          className={styles.entry}
        >
          <p className={styles.meta}>
            {/*
             * 落款也是一位可辨识的人：**同名同色**，一栏结论账里谁写的一眼看得出。
             * 认人靠的是名册（`signerIdentityOf`），不是专家表——`by` 是成员名，
             * 查专家表会让同一位在名册与落款上长成两个人。
             */}
            <span className={styles.expertFace} aria-hidden="true">
              <AgentIcon icon={signerIdentityOf(entry.by, props.members).icon} size={15} />
            </span>
            <span className={styles.expertName}>
              {signerIdentityOf(entry.by, props.members).label}
            </span>
          </p>
          <p className={styles.content}>{entry.content}</p>
        </article>
      ))}
    </section>
  );
}

/**
 * 属于**这一组人**的留言，按主题归组，组内按 seq 递增。
 *
 * 只取这一组的：一次会话里可以派好几拨人，每拨各有各的一张卡。整块板全画一遍的话，
 * 后一张卡会把前一张的账原样再摆一次，而那两份还会随着增量拉取各自漂移。
 *
 * 团长自己 `blackboard_write` 写下的那些不在这里——它们在转录里有自己那一行工具卡，
 * 位置就是它发生的地方。
 */
function groupsOf(
  entries: readonly BoardEntry[],
  members: readonly TeamMemberRow[],
): readonly (readonly [string, readonly BoardEntry[]])[] {
  const owned = new Set(
    members.flatMap((member) => (member.workItemId === undefined ? [] : [member.workItemId])),
  );
  const grouped = new Map<string, BoardEntry[]>();
  for (const entry of [...entries].sort((left, right) => left.seq - right.seq)) {
    if (!owned.has(entry.topic)) {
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
export function TeamBoard(props: { rows: readonly GuiRow[]; board: TeamBoardData }) {
  const members = membersOf(props.rows);
  const groups = groupsOf(props.board.entries, members);
  const shown = groups.reduce((count, [, entries]) => count + entries.length, 0);
  return (
    <section
      className={styles.board}
      data-team-board=""
      data-board-members={String(members.length)}
    >
      <div className={styles.roster} data-member-roster="">
        {members.map((member) => (
          <MemberCard key={member.id} member={member} />
        ))}
      </div>
      {/*
       * 留言那半截**总是在场**（哪怕是 0 条）：一块"还没有人收场"的空板与"这个团队
       * 压根没有黑板"在屏幕上必须分得开，而名册就是分开它们的那句话。
       */}
      <div className={styles.entries} data-board-entries={String(shown)}>
        {groups.map(([topic, entries]) => (
          <EntryGroup key={topic} topic={topic} entries={entries} members={members} />
        ))}
      </div>
    </section>
  );
}
