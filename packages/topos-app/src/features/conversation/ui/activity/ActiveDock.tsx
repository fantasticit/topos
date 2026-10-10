import { conversationWorkTreeOf } from '@/features/conversation/model/activity/conversation-work-tree.js';
import { Button } from 'antd';
import { CaretRight, ListChecks } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState } from 'react';

import {
  activeDockViewOf,
  NO_DOCK_PLUGINS,
  type DockItem,
  type DockPlugins,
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
import type { SummonPort } from '@/features/launchpad/application/index.js';
import { cardOfRef, type SummonCard } from '@/features/launchpad/model/index.js';
import { useLeavingRows } from '@/features/conversation/ui/activity/dock-presence.js';
import {
  DockDisabledNote,
  DockOverflowNote,
  DockRow,
} from '@/features/conversation/ui/activity/DockRows.js';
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
      aria-label={`活动进度 ${done} / ${total}`}
      title={`活动进度 ${done} / ${total}`}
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
/**
 * 面板要的插件那一半：依赖图与停用态（去重与移除用）、插件名（超出说明与停用脚注用）、
 * 「管理插件」去处。宿主没接目录时取缺省：没有依赖、没有停用、名字退回「插件」。
 */
export interface DockPluginInfo {
  readonly dock: DockPlugins;
  readonly titleOf: (owner: string) => string;
  readonly onManage?: (() => void) | undefined;
}

const NO_PLUGIN_INFO: DockPluginInfo = { dock: NO_DOCK_PLUGINS, titleOf: () => '插件' };

/** 「运行中」那一档：嵌在检视列里只看此刻在跑的那些。 */
function isRunning(item: DockItem): boolean {
  return item.kind === 'activity' ? item.status === 'running' : item.status === 'in_progress';
}

/** 有过活动行的插件（不论停没停用）——停用脚注只给本次打开期间见过、随后停用的那几个。 */
function ownersOf(rows: readonly GuiRow[]): readonly string[] {
  return [
    ...new Set(
      rows.flatMap((row) =>
        row.kind === 'view' && row.view?.activity !== undefined && row.pluginOwner !== undefined
          ? [row.pluginOwner]
          : [],
      ),
    ),
  ];
}

/**
 * 本次面板打开期间**刚停用**的插件。见过它在用、随后停用才记；面板卸载即清空
 * （与 §23.7 裁定 4 同一条规则）。
 */
function useRecentlyDisabled(owners: readonly string[], plugins: DockPlugins): readonly string[] {
  const seenEnabled = useRef(new Set<string>());
  const [disabled, setDisabled] = useState<readonly string[]>([]);
  useEffect(() => {
    const newly = owners.filter(
      (owner) => plugins.disabled(owner) && seenEnabled.current.has(owner),
    );
    for (const owner of owners) {
      if (!plugins.disabled(owner)) {
        seenEnabled.current.add(owner);
      }
    }
    if (newly.some((owner) => !disabled.includes(owner))) {
      setDisabled((current) => [...new Set([...current, ...newly])]);
    }
  }, [owners, plugins, disabled]);
  return disabled.filter((owner) => plugins.disabled(owner));
}

/** 列表：每个插件最后一行之后跟它的超出说明。 */
function DockList(props: {
  items: readonly DockItem[];
  overflow: ReadonlyMap<string, number>;
  info: DockPluginInfo;
  missingRowId: string | null;
  onNavigate: (rowId: string) => void;
}) {
  const { leaving, measure } = useLeavingRows(props.items);
  const lastIndexOf = new Map<string, number>();
  props.items.forEach((item, index) => {
    if (item.kind === 'activity') {
      lastIndexOf.set(item.owner, index);
    }
  });
  const ghostsAt = (index: number) =>
    leaving
      .filter((row) => row.index === index)
      .map((row) => (
        <DockRow
          key={`${row.item.rowId}::leaving`}
          item={row.item}
          missing={false}
          onNavigate={props.onNavigate}
          leavingHeight={row.height}
        />
      ));
  return (
    <ul className={styles.list ?? ''} data-active-dock-list="">
      {props.items.flatMap((item, index) => {
        const row = (
          <DockRow
            key={item.rowId}
            item={item}
            missing={props.missingRowId === item.rowId}
            onNavigate={props.onNavigate}
            measure={measure(item.rowId)}
          />
        );
        const before = ghostsAt(index);
        const extra =
          item.kind === 'activity' && lastIndexOf.get(item.owner) === index
            ? props.overflow.get(item.owner)
            : undefined;
        return extra === undefined
          ? [...before, row]
          : [
              ...before,
              row,
              <DockOverflowNote
                key={`${item.rowId}::overflow`}
                title={props.info.titleOf(item.kind === 'activity' ? item.owner : '')}
                count={extra}
              />,
            ];
      })}
      {leaving
        .filter((row) => row.index >= props.items.length)
        .map((row) => (
          <DockRow
            key={`${row.item.rowId}::leaving`}
            item={row.item}
            missing={false}
            onNavigate={props.onNavigate}
            leavingHeight={row.height}
          />
        ))}
    </ul>
  );
}

function GenericDock(props: {
  rows: readonly GuiRow[];
  tree?: readonly WorkItemView[];
  background?: BackgroundProcessPort | undefined;
  activeOnly?: boolean | undefined;
  embedded?: boolean | undefined;
  plugins?: DockPluginInfo | undefined;
}) {
  // 两遍都是对全部行的派生，按输入记住：面板随根组件每帧重渲，而行在别的会话来帧时不变。
  const tree = props.tree ?? NO_TREE;
  const info = props.plugins ?? NO_PLUGIN_INFO;
  const view = useMemo(
    () => activeDockViewOf(props.rows, tree, info.dock),
    [props.rows, tree, info.dock],
  );
  const owners = useMemo(() => ownersOf(props.rows), [props.rows]);
  const recentlyDisabled = useRecentlyDisabled(owners, info.dock);
  const overflow = useMemo(
    () => new Map(view.overflow.map((one) => [one.owner, one.count])),
    [view.overflow],
  );
  const hidden = view.overflow.reduce((sum, one) => sum + one.count, 0);
  const items = props.activeOnly ? view.items.filter(isRunning) : view.items;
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
  const pendingCount = items.length + hidden + (background?.runningCount ?? 0);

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
      <DockList
        items={items}
        overflow={overflow}
        info={info}
        missingRowId={missingRowId}
        onNavigate={handleNavigate}
      />
      {/*
       * **后台进程那一节**。两种形态挂的是同一个组件（团队形态在
       * `TeamActivityPanel` 里挂同一份），不是各写一份渲染——两处各写一份的后果不是
       * 报错，是其中一份哪天被改好了而另一份没有（`dock-shell.ts` 的文件头记着上
       * 一次）。两种形态互斥，因此同一条进程在一屏里不会出现两次。
       */}
      {props.background === undefined ? null : (
        <BackgroundProcessList view={props.background.view} onStop={props.background.stop} />
      )}
      {recentlyDisabled.map((owner) => (
        <DockDisabledNote key={owner} title={info.titleOf(owner)} onManage={info.onManage} />
      ))}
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
  if (summon === undefined || ref === null || ref === undefined) {
    return undefined;
  }
  const card = cardOfRef(summon, ref);
  return card?.kind === 'group' ? card : undefined;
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
  /** 插件的依赖图、停用态、名字与「管理插件」去处（通用活动行的去重、移除与说明）。 */
  plugins?: DockPluginInfo | undefined;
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
      {...(props.plugins === undefined ? {} : { plugins: props.plugins })}
    />
  );
}
