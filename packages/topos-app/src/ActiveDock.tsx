import { Button } from 'antd';
import { ChevronRight, ListChecks } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { AgentAvatar } from './AgentAvatar.js';
import { activeDockViewOf, type DockDepends, type DockItem } from './active-dock.js';
import {
  assigneeToneOf,
  noticeToneOf,
  processIdentityOf,
  taskToneOf,
  toolIdentityOf,
  type AgentIconKey,
  type AgentTone,
} from './agent-identity.js';
import { assigneeLabelOf } from './process-names.js';
import type { GuiRow } from './transcript-model.js';
import type { WorkItemView } from '@topos/core/protocol';
import styles from './active-dock.module.css';

/**
 * 窄于这个视口宽度就折叠成徽章。**看视口不看容器**（design.md「已知口子」）：
 * 侧栏展开/收起会改可用宽度，而这个断点只看 `window.innerWidth`，极窄侧栏 +
 * 中等视口时可能早折叠一档——保守方向可接受（宁可折叠不可遮挡对话区）。
 */
const NARROW_BREAKPOINT_PX = 1200;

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
 * `subagent` / `member` / `workflow` 走 `processIdentityOf`——与转录卡片同一个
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
 * 这里退而求其次，取 `TOOL_IDENTITY` 里代表"任务列表"这件事的那一档
 * （`work_create`，与 `TaskListCard` 外层卡片自己的 `data-tone="green"` 同源），
 * 不追求逐行状态着色——那是状态词（`statusLabel`）已经在说的话，图标再重复一遍
 * 状态没有增量信息。这是一处已知、说得出口的不完美对拍，不是漏改。
 */
function dockIdentityOf(item: DockItem): { tone: AgentTone; icon: AgentIconKey } {
  if (item.kind === 'task') {
    const identity = toolIdentityOf('work_create');
    return { tone: identity.tone, icon: identity.icon };
  }
  const identity = processIdentityOf({ kind: item.kind, name: item.name, expert: item.expert });
  return { tone: identity.tone, icon: identity.icon };
}

/**
 * 找到转录里那一行自己的锚点节点。**不拼 CSS 选择器字符串**——`rowId` 若带双引号
 * （协议里它是不透明字符串，不保证不含），`[data-dock-target="${rowId}"]` 这种插值
 * 会拼出语法错误的选择器，`querySelector` 当场抛 `SyntaxError`。改成取回全部锚点
 * 再按属性值精确比对，绕开转义这整个问题。
 */
function findRowAnchor(rowId: string): Element | null {
  const candidates = document.querySelectorAll('[data-dock-target]');
  for (const candidate of candidates) {
    if (candidate.getAttribute('data-dock-target') === rowId) {
      return candidate;
    }
  }
  return null;
}

/**
 * 行级锚点找不到时的**卡级**兜底。只有 `task` 会走到这一档：`TaskListCard` 折叠时
 * 内部每一行的 `data-dock-target` 跟着卸载（`ProcessShell.tsx` 的
 * `{open ? content : null}`），但卡片自己的节点不卸载，`TaskListCard.tsx` 在它
 * 的外层节点上留了一份 `data-dock-card-tasks`（这张卡装着哪些行标识，逗号分隔）。
 * `subagent`/`workflow` 的锚点直接挂在卡片自己的节点上（折叠只影响卡片内部详情
 * 区，锚点在外层不受影响），`TeamBoard` 干脆不折叠——三者都不需要这一档。
 */
function findTaskCardAnchor(rowId: string): Element | null {
  const cards = document.querySelectorAll('[data-dock-card-tasks]');
  for (const card of cards) {
    const ids = (card.getAttribute('data-dock-card-tasks') ?? '').split(',');
    if (ids.includes(rowId)) {
      return card;
    }
  }
  return null;
}

/** 卡片折叠着就点一下它自己的折叠头——和用户手动点开是同一个入口。 */
function expandTaskCardIfCollapsed(card: Element): void {
  if (card.getAttribute('data-process-open') === 'true') {
    return;
  }
  const toggle = card.querySelector('[data-process-toggle]');
  if (toggle instanceof HTMLElement) {
    toggle.click();
  }
}

function highlightElement(target: Element): void {
  /*
   * `styles.highlight` 在 `noUncheckedIndexedAccess` 下是 `string | undefined`。
   * `classList.add('')` 在浏览器与 jsdom 里都会抛 `DOMTokenList` 异常——本意是防
   * `undefined`，`?? ''` 那种写法反而换成了另一个必抛的空字符串，所以这里判空
   * 后直接跳过，不给一个必然出错的兜底值。**类不移除**——已知口子（design.md）：
   * 连点两次同一行，第二次动画不会重播，因为类还在。
   */
  const highlightClass = styles.highlight;
  if (highlightClass !== undefined) {
    target.classList.add(highlightClass);
  }
}

type DockNavigationOutcome = 'row' | 'card' | 'missing';

/**
 * 三档降级链（design.md 已知口子；review finding 1）。此前"目标不在 DOM 里就什么
 * 都不做"的免责理由是"那一行刚被转录移除，下次渲染面板里也没它了"——这句话有两条
 * 反例：折叠会卸载行级锚点（那一行没有移除，只是暂时看不见）；转录只渲染最后 400
 * 行（`AppTranscript.tsx` 的 `TRANSCRIPT_WINDOW`）而面板吃的是未截窗的全量，早期
 * 未完成的项会被挤出渲染窗口。两条都不该静默失败。
 *
 *  1. 行级锚点——多数情况下就是它，直接滚过去。
 *  2. 找不到就退到所属的任务清单卡（只有 `task` 有这一档）：折叠着就先展开，
 *     再滚过去。
 *  3. 两档都没找到——这一行既不在转录窗口里，也没有一张收着它的卡。调用方据此
 *     摆一条看得见的反馈。
 */
function navigateToDockTarget(rowId: string): DockNavigationOutcome {
  const row = findRowAnchor(rowId);
  if (row !== null) {
    row.scrollIntoView({ block: 'center' });
    highlightElement(row);
    return 'row';
  }
  const card = findTaskCardAnchor(rowId);
  if (card !== null) {
    expandTaskCardIfCollapsed(card);
    card.scrollIntoView({ block: 'center' });
    highlightElement(card);
    return 'card';
  }
  return 'missing';
}

function isNarrowViewport(breakpointPx: number): boolean {
  return window.innerWidth < breakpointPx;
}

/**
 * 折叠断点跟着窗口宽度走。**用 `resize` 而不是 `matchMedia`**：这个包的测试环境
 * 里 `matchMedia` 是一个恒为 `matches: false` 的桩（`test/setup.ts`），用它就测不出
 * 折叠这条行为；`resize` 事件真实存在、也真实可控。
 */
function useIsNarrowViewport(breakpointPx: number): boolean {
  const [narrow, setNarrow] = useState(() => isNarrowViewport(breakpointPx));
  useEffect(() => {
    const onResize = () => setNarrow(isNarrowViewport(breakpointPx));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [breakpointPx]);
  return narrow;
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
    return waiting === undefined ? '需先完成 1 项前置工作项' : `需先完成「${waiting}」`;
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
        <span className={styles.rowTitle ?? ''} data-dock-row-title="" title={item.title}>
          {item.title}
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
 * 活动面板：贴对话区右侧空白的只读面板。
 *
 * **两个来源，各答各的一半**（`topos-team-activity` design.md D5，取代
 * `topos-active-dock` 的 D4/D5）：
 *
 *  - `tree` 是当前会话那棵**工作项树的完整投影**——进度的分母、依赖的两端、以及这条
 *    会话一行都没建过的项，只有它说得出。它不是「第二份渲染」，是**第一份事实**。
 *  - `rows` 仍然要：`workflow` 那一档不是工作项，而成员名与专家名刻意没有上线，
 *    身份（图标 / 色调）只有转录行手里有。
 *
 * 仍然成立的两条：**自己不订阅任何东西**（纯派生，切会话换一份入参即可），
 * **不实现任何卡片内容**（黑板正文、`detail`、收场原因、产物一律只在转录里，D6）。
 * 点一下仍然滚到转录那一行（`data-dock-target` 那条锚点裁决继续有效）。
 */
export function ActiveDock(props: { rows: readonly GuiRow[]; tree?: readonly WorkItemView[] }) {
  const view = activeDockViewOf(props.rows, props.tree ?? []);
  const items = view.items;
  const narrow = useIsNarrowViewport(NARROW_BREAKPOINT_PX);
  const [expanded, setExpanded] = useExpandedDockState(items);
  const [wideCollapsed, setWideCollapsed] = useState(false);
  const [missingRowId, setMissingRowId] = useState<string | null>(null);

  if (items.length === 0) {
    /*
     * **一条活跃条目都没有就整个不渲染**，哪怕树上还有已完成的项：面板答的是
     * 「现在该做什么」，一屏「7/7」既不指导任何下一步，又占着对话区的位置。
     * 干完了这件事本身在转录里说得清清楚楚。
     */
    return null;
  }

  const handleNavigate = (rowId: string) => {
    const outcome = navigateToDockTarget(rowId);
    setMissingRowId(outcome === 'missing' ? rowId : null);
  };

  if (wideCollapsed || (narrow && !expanded)) {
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
        aria-label={`展开${DOCK_PANEL_NAME}：${items.length} 项未完成`}
        icon={<ListChecks size={16} />}
        onClick={() => {
          setWideCollapsed(false);
          setExpanded(true);
        }}
      >
        <span className={styles.badgeLabel ?? ''}>{DOCK_HEADING}</span>
        <span className={styles.badgeCount ?? ''} data-active-dock-count="">
          {items.length}
        </span>
      </Button>
    );
  }

  return (
    <aside className={styles.panel ?? ''} data-active-dock="">
      <div className={styles.panelHead ?? ''}>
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
              icon={<ChevronRight size={14} />}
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
        {view.progress.total === 0 ? null : (
          <DockProgressBar done={view.progress.done} total={view.progress.total} />
        )}
      </div>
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
    </aside>
  );
}
