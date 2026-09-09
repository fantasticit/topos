import { Button } from 'antd';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';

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
import { expertIdentityOf, memberIdentityOf } from '@/shared/lib/agent-identity.js';
import { BRAND_NAME } from '@/shared/lib/brand.js';
import { PROCESS_KIND_LABELS, processState } from '@/shared/lib/process-names.js';
import { AgentAvatar } from '@/shared/ui/AgentAvatar.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';
import { AgentProductIcon } from '@topos/ui/shared/ui/AgentProductIcon.js';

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
/**
 * 名字旁边那一格「用的是谁的本事」。只要事件给了专家，就必须摆出来。
 *
 * 两格各自回答一个问题（团里的哪个位置 / 这个位置上用的是谁的本事），所以缺省两个
 * 都要。展示名完全相同时省掉第二份文字，但专家字段仍用于头像与身份解析。
 */
function roleAsideOf(member: TeamMemberRow): string | undefined {
  if (member.expert.trim() === '') {
    return undefined;
  }
  const role = expertIdentityOf(member.expert).label;
  return role === rosterName(member.member) ? undefined : role;
}

/**
 * 这张卡该摆出来的**收场原因**（协议 `member.status.reason`）。
 *
 * 空串不摆：那是"上游明确无可奉告"，摆一个空框比不摆更糟——用户会以为界面又吞了
 * 什么。它与"上游没说"仍然分得开，分辨落在卡片根节点的 `data-fail-reason` 上
 * （在 / 不在），不落在这段正文上。
 */
function failureReasonOf(member: TeamMemberRow): string | undefined {
  return member.reason === undefined || member.reason === '' ? undefined : member.reason;
}

function runtimeLabelOf(member: TeamMemberRow): string {
  const execution = member.execution;
  if (execution === undefined) {
    return '运行环境未记录';
  }
  if (execution.kind === 'topos') {
    return `${BRAND_NAME}内置`;
  }
  if (execution.kind === 'a2a') {
    return '远程服务';
  }
  if (execution.provider === 'claude-code') {
    return '本机 · Claude Code';
  }
  if (execution.provider === 'codex') {
    return '本机 · Codex';
  }
  return `本机 · ${execution.provider}`;
}

function runtimeIconOf(member: TeamMemberRow) {
  const execution = member.execution;
  return execution?.kind === 'local-cli' &&
    (execution.provider === 'claude-code' || execution.provider === 'codex') ? (
    <AgentProductIcon provider={execution.provider} />
  ) : undefined;
}

function MemberCard(props: { member: TeamMemberRow }) {
  const { member } = props;
  const role = roleAsideOf(member);
  const reason = failureReasonOf(member);
  /**
   * 这张卡收起来了没有。**缺省展开**——收起是用户的动作，不是替他做的决定。
   *
   * 收的是"这一位得出了什么"（结论正文与失败原因），留的是"这是谁、他现在怎么样"
   * （抬头那一行）。一队人各写回一份结论时，读完之后它们仍占着整屏，而那时这几张卡
   * 剩下的信息量确实只有抬头。
   */
  const [collapsed, setCollapsed] = useState(false);
  return (
    <article
      className={styles.expert}
      data-member-name={member.member}
      data-member-expert={member.expert}
      data-member-status={member.status}
      data-execution-kind={member.execution?.kind}
      data-execution-provider={
        member.execution?.kind === 'local-cli' ? member.execution.provider : undefined
      }
      data-member-collapsed={String(collapsed)}
      data-tone={memberIdentityOf(member.member, member.expert).tone}
      // 活跃条目浮坞按这个属性把面板一行滚到它对应的转录行；挂在这一位成员自己的
      // 节点上，不是外层的团队卡——见 `openspec/changes/topos-active-dock/design.md` D4。
      data-dock-target={member.id}
      /*
       * 收场原因**原样挂在卡上**，空串照挂。上游没说这个键时 React 干脆不写这个属性
       * ——"这次没有原因"与"原因是一句空话"因此在 DOM 上也分得开，而这正是
       * 「原因被谁悄悄丢了」这个问题唯一还答得出的地方。
       */
      data-fail-reason={member.reason}
    >
      {/*
       * **还在跑的那位：一条彩带绕着边框走。**
       *
       * 为什么是 SVG 而不是纯 CSS：想让光带沿**周长匀速**跑，只有
       * `stroke-dashoffset` 做得到。试过 `conic-gradient` 旋转——它按**角度**均匀，
       * 而卡片是扁的，上下两条长边占掉绝大部分角度，光带会黏在底边、左右一闪而过
       * （实拍验证过）。`pathLength="100"` 把周长归一化成 100，于是 dash 的长度与
       * 速度都与卡片多宽多高无关，一行里宽窄不同的卡看起来是一致的。
       *
       * 尺寸与圆角走 CSS（`.flow rect`），这里只放结构：那样它跟着卡片自适应，
       * 不必把宽高读进 JS。
       */}
      {member.status === 'running' ? (
        <svg className={styles.flow} data-member-flow="" aria-hidden="true">
          <rect pathLength={100} />
        </svg>
      ) : null}
      <p className={styles.meta} data-member-meta="">
        <span className={styles.expertFace} aria-hidden="true">
          <AgentAvatar
            agent={member.expert}
            icon={memberIdentityOf(member.member, member.expert).icon}
            fallback={runtimeIconOf(member)}
            size={15}
            fill
          />
        </span>
        {/*
         * 名字是成员自己的；专家是"用的是谁的本事"。两者相同时只显示一次，头像
         * 仍按专家身份解析，既保留身份信息，也避免在窄卡抬头里重复占位。
         */}
        <span className={styles.expertName} data-roster-name="">
          {rosterName(member.member)}
        </span>
        {role === undefined ? null : (
          <span className={styles.expertRole} data-roster-expert="">
            {role}
          </span>
        )}
        <span className={styles.runtimeTag} data-member-runtime="">
          {runtimeLabelOf(member)}
        </span>
        <span className={styles.topicTag}>{processState(member.status)}</span>
        {/*
         * 折叠开关摆在抬头行尾。**它是这一行里唯一的交互元素**——整行可点会与卡片
         * 自己的锚点（活动面板滚到这里）抢同一次点击，而那条锚点是按属性找节点的，
         * 不靠点击。
         */}
        <Button
          type="text"
          size="small"
          className={styles.collapseToggle ?? ''}
          data-member-toggle=""
          aria-expanded={!collapsed}
          aria-label={collapsed ? '展开这位成员的结论' : '收起这位成员的结论'}
          icon={collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
          onClick={() => {
            setCollapsed(!collapsed);
          }}
        />
      </p>
      {/*
       * **跑砸 / 被叫停时那一句给人读的话，排在结论前面。**
       *
       * 与下面那块结论刻意分开：那一块是"它得出了什么"，这一块是"它为什么没走到底"。
       * 合起来之后，结论空着的失败（跑砸时 `summary` 按定义就是空的）就只剩一张写着
       * 「失败」的空卡——用户实测截图上的正是这一幕。
       *
       * **原样摆，不加一个字**：「执行失败」这种概括等于没说，模型与用户都据此做不了
       * 下一步；而原因是开集（崩溃的异常、叫停者给的话、预算耗尽），本来就没有一句
       * 通用的话概括得了它。
       *
       * 摆在 `data-member-meta` **之外**：抬头那一行是"谁 / 用谁的本事 / 什么状态"，
       * 挤进去会把这张窄卡的横向空间吃光（`roleAsideOf` 那条去重正是为了省它）。
       */}
      {reason === undefined || collapsed ? null : (
        // 桌面壳整页禁选，这一句失败原因是用户去搜索、去贴进 issue 的那句原文。
        <p className={styles.reason} data-member-reason="" data-selectable>
          {reason}
        </p>
      )}
      {/*
       * **结论是 markdown，不是纯文本。** 成员写回来的东西与子代理报告、助手正文
       * 是同一种：带标题、列表、行内代码。塞进一个 `<p>` 的结果是满屏 `**核心结论**`
       * 和裸着的反引号，而那恰恰是这张卡上唯一有信息量的部分。
       *
       * `live` 跟着状态走：还在跑的那位正一个字一个字往外吐，收尾了的就是定稿。
       */}
      {/* 桌面壳整页禁选，主理人的结论正是这块黑板存在的意义，得让用户抄得走。 */}
      {collapsed ? null : (
        <div className={styles.content} data-member-body="" data-selectable>
          <MarkdownBody text={member.task} live={member.status === 'running'} />
        </div>
      )}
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
          <MemberCard key={member.id} member={member} />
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
