import { conversationWorkTreeOf } from '@/features/conversation/model/activity/conversation-work-tree.js';
import { Button } from 'antd';
import { CaretRight, ListChecks } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState } from 'react';

import {
  activeDockViewOf,
  type DockDepends,
  type DockItem,
} from '@/features/conversation/model/activity/active-dock.js';
import type { BackgroundProcessPort } from '@/features/conversation/model/activity/background-processes.js';
import type { TeamBoardData } from '@/features/conversation/model/activity/team-board-data.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { BackgroundProcessList } from '@/features/conversation/ui/activity/BackgroundProcessList.js';
import { TeamActivityPanel } from '@/features/conversation/ui/activity/TeamActivityPanel.js';
import styles from '@/features/conversation/ui/activity/active-dock.module.css';
import {
  NARROW_BREAKPOINT_PX,
  navigateToDockTarget,
  useIsNarrowViewport,
} from '@/features/conversation/ui/activity/dock-shell.js';
import { mentionPlainText } from '@/shared/lib/mention.js';
import { MentionText } from '@/shared/ui/MentionText.js';
import type { SummonPort } from '@/features/launchpad/application/index.js';
import type { SummonCard } from '@/features/launchpad/model/index.js';
import {
  assigneeToneOf,
  noticeToneOf,
  processIdentityOf,
  taskToneOf,
  type AgentIconKey,
  type AgentTone,
} from '@/shared/lib/agent-identity.js';
import { assigneeLabelOf } from '@/shared/lib/process-names.js';
import { AgentAvatar } from '@/shared/ui/AgentAvatar.js';
import type { WorkItemView } from '@topos/plugin-work/wire';

/**
 * 面板的抬头，与它在 `aria-label` 里的自称。
 *
 * 此前面板**没有抬头**：一列卡片直接贴在进度条下面，第一次打开这个产品的人无从知道
 * 这一栏在讲什么、和左边的对话是什么关系。抬头答的是「这一列是什么」——
 * **「当前活动」**：不是历史、不是全部工作项，是此刻还没结束的那些。
 *
 * 两个词分工，不是同一件东西的两个叫法：`DOCK_HEADING` 是**内容**的名字（这一列列的是
 * 什么），`DOCK_PANEL_NAME` 是**这块界面**的名字（收起 / 展开的对象）。屏幕上同时只出现
 * 前者，后者只进 `aria-label`——那两处说的确实是两件事。
 */
const DOCK_HEADING = '当前活动';
const DOCK_PANEL_NAME = '活动面板';

/**
 * 一条活跃条目的图标 / 色调。
 *
 * `subagent` / `member` 走 `processIdentityOf`——与转录卡片同一个
 * 函数、同一份输入（`name`/`expert` 从 `GuiRow` 原样透传到 `DockItem`），保证面板
 * 与卡片对同一行给出同一份身份（design.md D5）。此前按 `kind` 取一档固定身份，
 * 同一个「调研员」在面板上是 violet/users-round、卡片上是 cyan/telescope，
 * 两位不同的团队成员在卡片上各有各的颜色、在面板上却挤成同一种——两处对不上
 * （review finding）。
 *
 * `task` 是唯一的例外：转录里单条任务行走的是 `taskToneOf(status)` + 一枚状态
 * 图形（`TaskListCard.tsx` 的 `TaskMark`：勾 / 转圈 / 惊叹号 / 圆圈叹号），那两样
 * 都不在 `agent-identity.ts` 的 `AgentIconKey` 闭集里，`processIdentityOf` 对
 * `task` 也没有专门分支（落到"没有 name"的兜底，退成灰色扳手，比现在还差）。
 * 这里退而求其次，取代表"任务列表"这件事的一档本地常量（与 `TaskListCard` 外层
 * 卡片自己的 `data-tone="green"` 同源），不追求逐行状态着色——那是状态词
 * （`statusLabel`）已经在说的话，图标再重复一遍状态没有增量信息。这是一处已知、
 * 说得出口的不完美对拍，不是漏改。
 *
 * 从前借 `toolIdentityOf('work_create')` 取这一档；插件工具兜底表随 v1 断代删除后
 * 那条路会退成灰色扳手，所以改为本地常量。
 */
const TASK_DOCK_IDENTITY: { readonly tone: AgentTone; readonly icon: AgentIconKey } = {
  tone: 'green',
  icon: 'list-checks',
};

function dockIdentityOf(item: DockItem): { tone: AgentTone; icon: AgentIconKey } {
  if (item.kind === 'task') {
    return { ...TASK_DOCK_IDENTITY };
  }
  const identity = processIdentityOf({ kind: item.kind, name: item.name, expert: item.expert });
  return { tone: identity.tone, icon: identity.icon };
}

/**
 * 窄窗口下"用户点开过面板"这份状态，什么时候该收回去。
 *
 * 此前的判据只在 `items.length === 0` 时触发，注释却写着"防上一条会话的展开状态
 * 带到下一条"——两句话对不上：会话 A（两条活跃条目，已展开）直接切到会话 B
 * （三条不同的条目，同样窄），中间没有经过"零条"这一帧，判据从未触发，`expanded`
 * 原样带过去（review finding）。
 *
 * 组件拿不到 `sessionId`（面板的入参就是 `rows`，design.md D1 定死的），只能靠
 * `rows` 自己的身份判断"这还是不是同一段故事"。这里的启发式是**这一次的活跃
 * 条目集合，与上一次相比有没有交集**：一条都不重合，且两边都不是空集，就当作
 * 换了一段（多半是切会话），收起面板；有交集就当作同一段的增量更新（比如又多了
 * 一条新任务），不去打断用户刚点开的面板。
 */
function useExpandedDockState(
  items: readonly DockItem[],
): readonly [boolean, (next: boolean) => void] {
  const [expanded, setExpanded] = useState(false);
  const previousIdsRef = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const previous = previousIdsRef.current;
    const current = new Set(items.map((item) => item.rowId));
    const overlaps = [...current].some((id) => previous.has(id));
    if (current.size === 0 || (previous.size > 0 && !overlaps)) {
      setExpanded(false);
    }
    previousIdsRef.current = current;
  }, [items]);
  return [expanded, setExpanded];
}

/**
 * 依赖那一格该说哪句话。
 *
 * **数出来的是「还差几项」（`pending`）而不是「声明了几项」（`count`）**：面板答的是
 * 「现在该做什么」，已经满足的那几条不改变下一步。`count` 只决定这一格画成哪种形状
 * （单前置一条连线、多前置一次汇合），不进这句话。
 *
 * **等的那一项报的是它的标题，不是它的标识**——工作项标识按协议是不透明串，摆给用户
 * 看就是这个仓库修过两次的那个毛病本身（`process-names.ts` 的 `PROCESS_KIND_LABELS`
 * 上方记着两次实测原话）。派生层解析不到标题时就不写那个键，这里跟着少说一句。
 *
 * **措辞**（`rules/user-facing-copy.md`）：说的是「前置工作项」而不是「任务」——
 * 「任务」在这个产品里不是正式名称，术语表钉死的那个词是「工作项」；而「前置」是这句话
 * 真正的信息量所在（不是随便几项，是挡着它的那几项）。「当前在等」这种口语改成
 * 「当前等待」。
 */
function dependsTextOf(depends: DockDepends): string {
  const waiting = depends.waitingFor;
  if (depends.pending === 1) {
    // 这句最终既当可见正文也当 `title`，而 `waiting` 是**另一条工作项的标题**——同一批
    // 数据、同一种泄漏（标题那一行收了，正下方这一行漏了，独立评审点名的就是这处）。
    return waiting === undefined
      ? '需先完成 1 项前置工作项'
      : `需先完成「${mentionPlainText(waiting)}」`;
  }
  const counted = `需先完成 ${depends.pending} 项前置工作项`;
  return waiting === undefined ? counted : `${counted}，当前等待「${waiting}」`;
}

/**
 * 依赖的呈现：**单前置一条连线，多前置一次汇合**。
 *
 * 两种形状分得开这件事本身有信息量——一条链上的下一环与一个多路汇合点，用户要做的
 * 判断不一样（前者盯住那一项，后者得看还差哪几项）。形状只出档位名
 * （`data-depends-shape`），怎么画在样式里，颜色一个字面量都不进组件
 * （`rules/frontend-theming.md`）。
 */
function DockDependsRow(props: { depends: DockDepends }) {
  const depends = props.depends;
  const text = dependsTextOf(depends);
  return (
    <span
      className={styles.rowDepends ?? ''}
      data-dock-row-depends=""
      data-depends-shape={depends.count > 1 ? 'join' : 'link'}
      data-depends-count={depends.count}
      data-depends-pending={depends.pending}
      title={text}
    >
      <span className={styles.dependsMark ?? ''} aria-hidden="true" />
      <span className={styles.dependsText ?? ''}>{text}</span>
    </span>
  );
}

/**
 * 元信息那一行：**「这是什么」在左，「谁在干」紧随其后**，四类位置一致。
 *
 * 两格问的是两个问题，所以是两格；但**它们偶尔说同一句话**——一条成员项的执行者恒为
 * 「团队成员」，与它的类别词逐字相同（`active-dock.ts` 的 `DOCK_KIND_LABELS` 特意让
 * 这两处对得上，就是为了这里比得出来）。同一张卡上把同一件事说两遍，读者会去找那个
 * 并不存在的差别，所以重了就只留类别那一格。
 *
 * `assignee` 的「该不该标、标成哪句话」仍然走 `process-names.ts` 的 `assigneeLabelOf`
 * ——与 `TaskListCard.tsx` 同一个函数，两处判据不会再各写一份而漂移（review finding：
 * 此前这里只对 `job` 标，`TaskListCard` 对任何非 `self` 都标，`assignee: 'user'`
 * ——正等着用户本人动手的那一条——在面板上和普通项长得一模一样）。
 */
function DockMetaRow(props: { item: DockItem }) {
  const item = props.item;
  const assigneeLabel = assigneeLabelOf(item.assignee);
  const assigneeTone = item.assignee === undefined ? undefined : assigneeToneOf(item.assignee);
  const redundant = assigneeLabel === item.kindLabel;
  return (
    <span className={styles.rowMeta ?? ''} data-dock-row-meta="">
      <span className={styles.rowKind ?? ''} data-dock-row-kind="">
        {item.kindLabel}
      </span>
      {assigneeLabel === undefined || redundant ? null : (
        <span className={styles.rowBadge ?? ''} data-dock-row-badge="" data-tone={assigneeTone}>
          {assigneeLabel}
        </span>
      )}
    </span>
  );
}

/**
 * 卡片的头一行：身份章 + 主标题 + 状态徽章。**三格的位置在四类之间恒定**，
 * 扫一眼就知道去哪儿找状态（本轮的判据之一）。
 *
 * 状态那枚徽章的色调走 `taskToneOf`——与转录里任务行同一个函数，面板不新建一张
 * 「状态 → 颜色」的表。它吃的是**状态枚举**（`item.status`）而不是那个中文词：
 * 从措辞反查颜色的话，`processState` 一改字面量这里就静默退回中性档。
 */
function DockCardHead(props: {
  item: DockItem;
  identity: { tone: AgentTone; icon: AgentIconKey };
}) {
  const { item, identity } = props;
  return (
    <>
      <span className={styles.rowAvatar ?? ''} data-dock-row-avatar="" aria-hidden="true">
        {/*
         * **有头像就画那位的脸，没有就退回身份图标。** 名字来自 `item.expert`
         * （事件里那个专家名），表由 `AgentAvatarProvider` 给——那两处此前都刻意
         * 不上屏，理由是"面板不显示这两个字段"；显示的仍然不是那个字符串，
         * 是它对应的那张脸。
         */}
        <AgentAvatar
          {...(item.expert === undefined ? {} : { agent: item.expert })}
          icon={identity.icon}
          size={15}
          fill
        />
      </span>
      <span className={styles.rowText ?? ''}>
        {/*
         * **标题里有引用就画成芯片**，别把内部 mention 文法摆给
         * 用户看（`rules/user-facing-copy.md` 禁令一）。工作项的标题来自用户那句话，
         * 里面本来就可能挂着专家、文件等引用。
         *
         * 悬浮提示只吃字符串，因此走 `mentionPlainText`——那个函数的注释逐字写着
         * 这个场景：花括号原样摆出去，读屏软件会一个字符一个字符念出来。
         */}
        <span
          className={styles.rowTitle ?? ''}
          data-dock-row-title=""
          title={mentionPlainText(item.title)}
        >
          <MentionText text={item.title} />
        </span>
        <DockMetaRow item={item} />
      </span>
      {item.statusLabel === undefined ? null : (
        <span
          className={styles.rowStatus ?? ''}
          data-dock-row-status=""
          data-tone={taskToneOf(item.status)}
        >
          {item.statusLabel}
        </span>
      )}
    </>
  );
}

/**
 * 一条活跃条目**一张卡**（本轮改动的主体）。
 *
 * 此前四类共用的是一个**扁平模板**：图标、标题、徽章、状态词挤在同一行，靠字号与
 * 灰度区分。窄栏里那一行一挤就全是省略号，而"这条是什么、谁在干、卡在哪"三件事在
 * 视觉上没有层级差别——一屏扫过去只能一条条读。
 *
 * 现在四类共用同一套**卡片语法**，每类只填得出自己有的那几格（D5 那张表就是这么排的）：
 *
 * ```
 * ┌──────────────────────────────────┐
 * │ [章]  主标题（至多两行）    [状态] │  ← 身份 + 标题 + 状态，四类都有
 * │       类别 · 执行者              │  ← 元信息，四类都有（执行者可缺）
 * │ └─ 需先完成「安全审计结论」        │  ← 依赖，只有 task / member 有
 * │ ▁ 该条目不在当前对话记录中…       │  ← 定位失败，点过才有
 * └──────────────────────────────────┘
 * ```
 *
 * **结构上刻意保持的两条**（既有用例钉着它们，样式换了不该动那些用例）：
 * `data-dock-row` 仍在那个可点的按钮上、身份 `data-tone` 也仍在它上面（转录卡与面板
 * 的身份对拍用它）；依赖与定位失败两格仍是那个按钮的**兄弟节点**（`~` 选择器与
 * `parentElement` 查询都指着这层关系）。
 */
function DockRow(props: { item: DockItem; missing: boolean; onNavigate: (rowId: string) => void }) {
  const item = props.item;
  const identity = dockIdentityOf(item);
  return (
    <li className={styles.card ?? ''} data-dock-kind={item.kind} data-tone={identity.tone}>
      <Button
        type="text"
        className={styles.rowButton ?? ''}
        data-dock-row={item.rowId}
        data-tone={identity.tone}
        onClick={() => props.onNavigate(item.rowId)}
      >
        <DockCardHead item={item} identity={identity} />
      </Button>
      {item.depends === undefined ? null : <DockDependsRow depends={item.depends} />}
      {props.missing ? (
        /*
         * **看得见的反馈，不静默失败**（review finding 1）。不设定时消失的计时器：
         * 一条留到下一次交互才收起的提示，比一条几秒后自己消失、用户没看清就没了
         * 的提示更可靠——"看得见"这条要求，持续可见比短暂可见更稳妥。下一次点
         * 任意一行（包括同一行再点一次）都会重新判定，成功就自然带走这条提示
         * （见 `ActiveDock` 里 `handleNavigate` 的实现）。
         *
         * **措辞**：此前是「暂时无法定位到该条目」——「暂时」是句安慰话（它多半不会
         * 自己好转），而整句没说出这是为什么。现在说清状态与原因两段。
         * **第三段（下一步）故意空着**：`rules/user-facing-copy.md` 明令"不许指向一个
         * 不存在的动作"，而这一刻界面上确实没有"跳到那条会话去看"的入口——编一句
         * 「请到某处查看」比少说一句更糟。有了那个入口再补这一段。
         */
        <span
          className={styles.rowMissing ?? ''}
          data-dock-row-missing=""
          data-tone={noticeToneOf('warn')}
        >
          该条目不在当前对话记录中，可能来自其他会话或已超出显示范围
        </span>
      ) : null}
    </li>
  );
}

/**
 * 全局进度那一格：整棵树 `done` / 全部，**不分人**。
 *
 * 「每位成员各自的 n/m」与「这位成员当前在做什么」两格**不做**
 * （`topos-team-activity` design.md D5 裁决）：线上每一条成员项的 `assignee` 都是同一个
 * 常量，成员名在协议明写要丢掉的 `params` 里，没有任何分组键。在界面上拿一个恒等于
 * 同一个值的字段冒充分组，得到的是一格看起来有意义、实际恒为「全体」的数字。
 *
 * **参考图里那格「0 消息」同样空着**，理由是同一条判据：dsh 数的是**未读积压**，
 * 而 topos 的黑板没有已读状态，能数的只有累计写入数——一个只增不减的计数器答不了
 * 「现在该做什么」，过不了 D6 那条「不翻页就得知道」的判据。
 */
function DockProgressBar(props: { done: number; total: number }) {
  const { done, total } = props;
  const ratio = total === 0 ? 0 : Math.round((done / total) * 100);
  return (
    <span
      className={styles.progress ?? ''}
      data-dock-progress=""
      data-progress-done={done}
      data-progress-total={total}
      aria-label={`工作项进度 ${done} / ${total}`}
      title={`工作项进度 ${done} / ${total}`}
    >
      <span className={styles.progressTrack ?? ''} aria-hidden="true">
        <span className={styles.progressFill ?? ''} style={{ width: `${ratio}%` }} />
      </span>
      <span className={styles.progressText ?? ''} aria-hidden="true">
        {done}/{total}
      </span>
    </span>
  );
}

/**
 * **通用形态**的活动面板：贴对话区右侧空白的只读面板。
 *
 * **两个来源，各答各的一半**（`topos-team-activity` design.md D5，取代
 * `topos-active-dock` 的 D4/D5）：
 *
 *  - `tree` 是当前会话那棵**工作项树的完整投影**——进度的分母、依赖的两端、以及这条
 *    会话一行都没建过的项，只有它说得出。它不是「第二份渲染」，是**第一份事实**。
 *  - `rows` 仍然要：成员名与专家名刻意没有上线，身份（图标 / 色调）只有转录行手里有。
 *
 * 仍然成立的两条：**自己不订阅任何东西**（纯派生，切会话换一份入参即可），
 * **不实现任何卡片内容**（黑板正文、`detail`、收场原因、产物一律只在转录里，D6）。
 * 点一下仍然滚到转录那一行（`data-dock-target` 那条锚点裁决继续有效）。
 *
 * **这条路在 `topos-team-orchestration` 二期里一个字都没改**：改的只是它上面多了一个
 * 判形态的壳（见 {@link ActiveDock}），以及断点与导航两件事搬去了 `dock-shell.ts`。
 */
function GenericDock(props: {
  rows: readonly GuiRow[];
  tree?: readonly WorkItemView[];
  background?: BackgroundProcessPort | undefined;
  activeOnly?: boolean | undefined;
  embedded?: boolean | undefined;
}) {
  // 两遍都是对全部行的派生，按输入记住：面板随根组件每帧重渲，而行在别的会话来帧时不变。
  const tree = props.tree ?? NO_TREE;
  const view = useMemo(() => activeDockViewOf(props.rows, tree), [props.rows, tree]);
  const items = props.activeOnly
    ? view.items.filter((item) => item.status === 'in_progress')
    : view.items;
  const narrow = useIsNarrowViewport(NARROW_BREAKPOINT_PX);
  const [expanded, setExpanded] = useExpandedDockState(items);
  const [wideCollapsed, setWideCollapsed] = useState(false);
  const [missingRowId, setMissingRowId] = useState<string | null>(null);

  /**
   * 后台进程那一节的内容。**不给这个 prop 就恒为空**，通用面板因此与接这一节之前
   * 逐字同构——既有的每一条用例都不传它。
   */
  const background = props.background?.view;
  const processes = background?.items.length ?? 0;
  /**
   * 徽章上那个数。**只数还没完的**：未完成的活跃条目，加上此刻还在跑的后台进程。
   * 已经收场的后台进程不进这个数——它们不指导任何下一步，而徽章问的正是"还欠什么"。
   */
  const pendingCount = items.length + (background?.runningCount ?? 0);

  if (items.length === 0 && processes === 0) {
    /*
     * **一条活跃条目、一条后台进程都没有就整个不渲染**，哪怕树上还有已完成的项：
     * 面板答的是「现在该做什么」，一屏「7/7」既不指导任何下一步，又占着对话区的位置。
     * 干完了这件事本身在转录里说得清清楚楚。
     */
    return null;
  }

  const handleNavigate = (rowId: string) => {
    const outcome = navigateToDockTarget(rowId);
    setMissingRowId(outcome === 'missing' ? rowId : null);
  };

  if (!props.embedded && (wideCollapsed || (narrow && !expanded))) {
    if (pendingCount === 0) {
      /*
       * **不摆一个写着 0 的徽章。** 走到这里只可能是「面板收着，而剩下的全是已经收场
       * 的后台进程」——那时既没有未完成的条目，也没有在跑的进程，徽章上的数字只会是
       * 一个没有信息量的 0，而用户还得点开才知道里面什么都不欠。展开着的时候那几条
       * 仍然在（停掉的结果要原地看得见），这里只是不主动把用户叫回来。
       */
      return null;
    }
    return (
      <Button
        type="default"
        className={styles.badge ?? ''}
        data-active-dock-badge=""
        /*
         * **措辞**：此前是「N 项活跃」——一个只有屏幕阅读器听得到的句子，既没说这枚
         * 数字是什么的数字，也没说点它会发生什么。一条 `aria-label` 与一句可见文案
         * 受同一条判据管（`rules/user-facing-copy.md`：读完知不知道下一步该做什么）。
         */
        aria-label={`展开${DOCK_PANEL_NAME}：${pendingCount} 项未完成`}
        icon={<ListChecks size={16} />}
        onClick={() => {
          setWideCollapsed(false);
          setExpanded(true);
        }}
      >
        <span className={styles.badgeLabel ?? ''}>{DOCK_HEADING}</span>
        <span className={styles.badgeCount ?? ''} data-active-dock-count="">
          {pendingCount}
        </span>
      </Button>
    );
  }

  return (
    <aside className={styles.panel ?? ''} data-active-dock="">
      {!props.embedded || view.progress.total > 0 ? (
        <div className={styles.panelHead ?? ''} data-active-dock-head="">
          {props.embedded ? null : (
            <div className={styles.panelTitleRow ?? ''}>
              <span className={styles.panelTitle ?? ''} data-dock-heading="">
                {DOCK_HEADING}
              </span>
              <div className={styles.panelActions ?? ''}>
                <Button
                  type="text"
                  shape="circle"
                  className={styles.collapseButton ?? ''}
                  data-active-dock-collapse=""
                  aria-label={`收起${DOCK_PANEL_NAME}`}
                  icon={<CaretRight size={14} />}
                  onClick={() => {
                    if (narrow) {
                      setExpanded(false);
                      return;
                    }
                    setWideCollapsed(true);
                  }}
                />
              </div>
            </div>
          )}
          {view.progress.total === 0 ? null : (
            <DockProgressBar done={view.progress.done} total={view.progress.total} />
          )}
        </div>
      ) : null}
      <ul className={styles.list ?? ''} data-active-dock-list="">
        {items.map((item) => (
          <DockRow
            key={item.rowId}
            item={item}
            missing={missingRowId === item.rowId}
            onNavigate={handleNavigate}
          />
        ))}
      </ul>
      {/*
       * **后台进程那一节**。两种形态挂的是同一个组件（团队形态在
       * `TeamActivityPanel` 里挂同一份），不是各写一份渲染——两处各写一份的后果不是
       * 报错，是其中一份哪天被改好了而另一份没有（`dock-shell.ts` 的文件头记着上
       * 一次）。两种形态互斥，因此同一条进程在一屏里不会出现两次。
       */}
      {props.background === undefined ? null : (
        <BackgroundProcessList view={props.background.view} onStop={props.background.stop} />
      )}
    </aside>
  );
}

/**
 * 这一段带着的那个团，在召唤目录里是哪一张卡。
 *
 * **认不出就当没带**（`teams` 还没拉回来的那一帧是真实存在的：`useSummon` 先报
 * `summoned`，清单晚一步到）。退回通用面板，而不是画一块什么都填不出来的空板——
 * 与协议对 `assignee` 那条「认不出就当没有」的处置同向。
 */
function summonedTeamOf(summon: SummonPort | undefined): SummonCard | undefined {
  const ref = summon?.summoned;
  if (summon === undefined || ref === null || ref === undefined || ref.kind !== 'team') {
    return undefined;
  }
  return summon.teams.find((card) => card.id === ref.id);
}

/**
 * 活动面板的**接缝**（`topos-team-orchestration` D7）：它只判形态，一行渲染都不做。
 *
 *  - 这一段带着团队 → {@link TeamActivityPanel}（名册、分段进度、依赖图）；
 *  - 否则 → {@link GenericDock}，**与二期之前逐字相同**。
 *
 * **接缝在这里而不在调用点**：`AppShell` 那一处只知道"现在该不该摆活动面板"，
 * 它没有理由知道"活动面板有两种"。判据挪到调用点的话，将来多一种形态就要同时改
 * 两个文件，而漏改的那一处不报错——它只是永远走通用那条路。
 */
const NO_TREE: readonly WorkItemView[] = [];

export function ActiveDock(props: {
  rows: readonly GuiRow[];
  tree?: readonly WorkItemView[];
  /** 这一段带着谁 + 召唤目录。**不给即恒走通用面板。** */
  summon?: SummonPort | undefined;
  /** 黑板：未读数由它与游标算出来（`unreadCountOf`），面板不重算一遍。 */
  board?: TeamBoardData | undefined;
  /**
   * 后台进程那一节的内容与「停止」。**不给即那一节不存在**——与 `preview.seam`
   * 那条样板同向：接不上的结果是明确的少一块，不是一个点了没反应的按钮。
   *
   * 它**递给两种形态**，因为那一节与"这一段带不带团队"毫无关系：一条 `pnpm dev`
   * 不因为召唤了一个专家团就变成另一件事。
   */
  background?: BackgroundProcessPort | undefined;
  activeOnly?: boolean | undefined;
  embedded?: boolean | undefined;
}) {
  const given = props.tree ?? NO_TREE;
  const tree = useMemo(() => conversationWorkTreeOf(props.rows, given), [props.rows, given]);
  const team = summonedTeamOf(props.summon);
  if (team !== undefined) {
    return (
      <TeamActivityPanel
        card={team}
        tree={tree}
        embedded={props.embedded}
        {...(props.board === undefined ? {} : { board: props.board })}
        {...(props.background === undefined ? {} : { background: props.background })}
      />
    );
  }
  return (
    <GenericDock
      rows={props.rows}
      tree={tree}
      activeOnly={props.activeOnly}
      embedded={props.embedded}
      {...(props.background === undefined ? {} : { background: props.background })}
    />
  );
}
