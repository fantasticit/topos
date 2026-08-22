import { Button } from 'antd';
import { ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { AgentIcon } from './AgentIcon.js';
import { activeDockItemsOf, type DockItem } from './active-dock.js';
import {
  assigneeToneOf,
  noticeToneOf,
  processIdentityOf,
  toolIdentityOf,
  type AgentIconKey,
  type AgentTone,
} from './agent-identity.js';
import { assigneeLabelOf } from './process-names.js';
import type { GuiRow } from './transcript-model.js';
import styles from './active-dock.module.css';

/**
 * 窄于这个视口宽度就折叠成徽章。**看视口不看容器**（design.md「已知口子」）：
 * 侧栏展开/收起会改可用宽度，而这个断点只看 `window.innerWidth`，极窄侧栏 +
 * 中等视口时可能早折叠一档——保守方向可接受（宁可折叠不可遮挡对话区）。
 */
const NARROW_BREAKPOINT_PX = 1200;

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

function DockRow(props: { item: DockItem; missing: boolean; onNavigate: (rowId: string) => void }) {
  const item = props.item;
  const identity = dockIdentityOf(item);
  /*
   * `assignee` 的"该不该标、标成哪句话"走 `process-names.ts` 的 `assigneeLabelOf`
   * ——与 `TaskListCard.tsx` 同一个函数，两处判据不会再各写一份而漂移
   * （review finding：此前这里只对 `job` 标，`TaskListCard` 对任何非 `self` 都标，
   * `assignee: 'user'`——正等着用户本人动手的那一条——在面板上和普通项长得
   * 一模一样）。
   */
  const assigneeLabel = assigneeLabelOf(item.assignee);
  const assigneeTone = item.assignee === undefined ? undefined : assigneeToneOf(item.assignee);
  return (
    <li>
      <Button
        type="text"
        className={styles.rowButton ?? ''}
        data-dock-row={item.rowId}
        data-tone={identity.tone}
        onClick={() => props.onNavigate(item.rowId)}
      >
        <span className={styles.rowIcon ?? ''} aria-hidden="true">
          <AgentIcon icon={identity.icon} size={14} />
        </span>
        <span className={styles.rowTitle ?? ''}>{item.title}</span>
        {assigneeLabel === undefined ? null : (
          <span className={styles.rowBadge ?? ''} data-dock-row-badge="" data-tone={assigneeTone}>
            {assigneeLabel}
          </span>
        )}
        {item.statusLabel === undefined ? null : (
          <span className={styles.rowStatus ?? ''} data-dock-row-status="">
            {item.statusLabel}
          </span>
        )}
      </Button>
      {props.missing ? (
        /*
         * **看得见的反馈，不静默失败**（review finding 1）。不设定时消失的计时器：
         * 一条留到下一次交互才收起的提示，比一条几秒后自己消失、用户没看清就没了
         * 的提示更可靠——"看得见"这条要求，持续可见比短暂可见更稳妥。下一次点
         * 任意一行（包括同一行再点一次）都会重新判定，成功就自然带走这条提示
         * （见 `ActiveDock` 里 `handleNavigate` 的实现）。
         */
        <span
          className={styles.rowMissing ?? ''}
          data-dock-row-missing=""
          data-tone={noticeToneOf('warn')}
        >
          暂时无法定位到该条目
        </span>
      ) : null}
    </li>
  );
}

/**
 * 活跃条目浮坞：贴对话区右侧空白的只读导航器。
 *
 * **内容只吃 `rows`，自己不订阅任何东西**（design.md D1）——活跃条目由
 * `activeDockItemsOf` 从当前会话的 `rows` 纯派生，切会话换一份 `rows` 面板自然
 * 跟着换，新会话没有行面板自然没有条目，这条不必靠"记得清空"。
 *
 * **面板不实现任何卡片内容**：这是导航器与第二份渲染之间的分叉，见 D4。
 */
export function ActiveDock(props: { rows: readonly GuiRow[] }) {
  const items = activeDockItemsOf(props.rows);
  const narrow = useIsNarrowViewport(NARROW_BREAKPOINT_PX);
  const [expanded, setExpanded] = useExpandedDockState(items);
  const [missingRowId, setMissingRowId] = useState<string | null>(null);

  if (items.length === 0) {
    return null;
  }

  const handleNavigate = (rowId: string) => {
    const outcome = navigateToDockTarget(rowId);
    setMissingRowId(outcome === 'missing' ? rowId : null);
  };

  if (narrow && !expanded) {
    return (
      <Button
        type="default"
        className={styles.badge ?? ''}
        data-active-dock-badge=""
        aria-label={`${items.length} 项活跃`}
        onClick={() => setExpanded(true)}
      >
        {items.length}
      </Button>
    );
  }

  return (
    <aside className={styles.panel ?? ''} data-active-dock="">
      {narrow ? (
        <div className={styles.panelHead ?? ''}>
          <Button
            type="text"
            shape="circle"
            className={styles.collapseButton ?? ''}
            data-active-dock-collapse=""
            aria-label="收起"
            icon={<ChevronRight size={14} />}
            onClick={() => setExpanded(false)}
          />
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
    </aside>
  );
}
