/**
 * **团队形态**的活动面板（`topos-team-orchestration` D7）。
 *
 * 这一段带着团队时，右侧那块面板换成这一份：抬头统计、主理人卡、分段进度、一条提示、
 * 成员名册、工作项依赖图、选中项详情。不带团队时走的仍然是 `ActiveDock.tsx` 里那条
 * 通用路，**那条路一个字没改**。
 *
 * ## 它自己不算任何东西
 *
 * 一屏的全部内容由 `team-activity-data.ts` 的 `teamActivityViewOf` 一次算出来
 * （纯函数，用例主战场）。这份文件只做三件事：**把视图模型摆出来、收敛交互状态、
 * 把点击转成一次转录跳转**。派生逻辑漏到组件里的后果是它再也测不动——
 * 那正是 `active-dock.ts` 与 `ActiveDock.tsx` 分开的理由。
 *
 * ## 抬头用这个团队自己的名字
 *
 * 参考图的抬头写着别家产品名（`AgentTeams 活动`）。**抄一个别家产品名进抬头是不用
 * 讨论的错**，所以这里用 `SummonCard.displayName`（缺席退到团队标识，见派生层）。
 *
 * ## 与参考图的三处出入，如实记
 *
 *  1. **团队名不再单独占一行**。参考图抬头是产品名、下面一行才是团队名；这里抬头
 *     已经是团队名，再印一遍就是同一张卡上把同一件事说两遍（`summon-catalog.ts` 的
 *     `twoLines` 为同一个毛病立过判据）。那一行因此只剩三格统计。
 *  2. **右上角两枚按钮各自都是真动作**：一枚把两块分区一起折起来，一枚收起整块面板。
 *     参考图那枚「面板 / 侧栏切换」在 topos 里没有对应物，**摆一枚点了什么都不发生的
 *     按钮比少一枚更糟**（`rules/user-facing-copy.md`：不许指向一个不存在的动作）。
 *  3. **成员卡上没有那枚三点图标**，同一条理由：它背后没有菜单。
 */
import { Button } from 'antd';
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, Users } from 'lucide-react';
import { useState } from 'react';

import { NARROW_BREAKPOINT_PX, navigateToDockTarget, useIsNarrowViewport } from './dock-shell.js';
import { TeamDag } from './TeamDag.js';
import { TeamLeaderCard } from './TeamLeaderCard.js';
import { TeamRoster } from './TeamRoster.js';
import { TeamTaskDetail } from './TeamTaskDetail.js';
import { teamActivityViewOf, type TeamHint, type TeamTaskNode } from './team-activity-data.js';
import { unreadCountOf, type TeamBoardData } from './team-board-data.js';
import type { SummonCard } from './summon-catalog.js';
import type { WorkItemView } from '@topos/core/protocol';
import styles from './team-activity.module.css';

/** 这块界面在 `aria-label` 里的自称。屏幕上出现的是「<团队名> 活动」那一行。 */
const PANEL_NAME = '团队活动面板';

/**
 * 提示条那一句。**派生层只回答"是哪一档、指着哪一项"**，措辞归这里——
 * 用例因此断得住结构而不必断文案（`topos/no-presentation-assertion`）。
 *
 * **短号永远带着标题**（D8）：`t3` 单独出现与一串不透明标识对用户是同一件东西。
 */
function hintTextOf(hint: TeamHint): string {
  if (hint.kind === 'blocked') {
    const subject =
      hint.others === 0
        ? `${hint.task.code}「${hint.task.title}」`
        : `${hint.task.code}「${hint.task.title}」等 ${hint.others + 1} 项`;
    const rest =
      hint.movable === 0 ? '，暂无其他可推进的工作项' : `，其余 ${hint.movable} 项不受影响`;
    return `${subject}正在等待前置工作项${rest}`;
  }
  if (hint.kind === 'running') {
    return `${hint.count} 项工作项进行中`;
  }
  if (hint.kind === 'idle') {
    return `${hint.count} 项工作项尚未开始`;
  }
  return '全部工作项已交付';
}

/**
 * 分段进度：**按状态分段，不是一条单色条**。
 *
 * 计数为 0 的档**不画段**（一条零宽的色带只是噪音），但核心三档仍然进图例——
 * 「已交付 0」说的是"到此刻一件都还没交付"，而一格空白说不出这句话。
 */
function TeamProgressBar(props: { view: ReturnType<typeof teamActivityViewOf> }) {
  const { progress, stats } = props.view;
  const total = Math.max(stats.total, 1);
  return (
    <div className={styles.progressBlock ?? ''} data-team-progress="">
      <span className={styles.sectionLabel ?? ''}>总进度</span>
      <span className={styles.progressTrack ?? ''} aria-hidden="true">
        {progress
          .filter((segment) => segment.count > 0)
          .map((segment) => (
            <span
              key={segment.id}
              className={styles.progressSegment ?? ''}
              data-progress-segment={segment.id}
              data-count={segment.count}
              data-tone={segment.tone}
              style={{ flexGrow: segment.count / total }}
            />
          ))}
      </span>
      <span className={styles.legend ?? ''}>
        {progress
          .filter((segment) => segment.legend)
          .map((segment) => (
            <span
              key={segment.id}
              className={styles.legendItem ?? ''}
              data-progress-legend={segment.id}
              data-tone={segment.tone}
            >
              <span className={styles.legendDot ?? ''} aria-hidden="true" />
              {segment.label}
              <span className={styles.legendCount ?? ''}>{segment.count}</span>
            </span>
          ))}
      </span>
    </div>
  );
}

/** 抬头那一行：团队名 + 活跃指示 + 两枚各自都有真动作的按钮。 */
function TeamPanelHead(props: {
  teamName: string;
  live: boolean;
  sectionsOpen: boolean;
  onToggleSections: () => void;
  onCollapse: () => void;
}) {
  return (
    <div className={styles.head ?? ''}>
      <span className={styles.title ?? ''} data-team-heading="" title={`${props.teamName} 活动`}>
        <span
          className={styles.live ?? ''}
          data-team-live=""
          data-live={props.live ? 'on' : 'off'}
          aria-hidden="true"
        />
        {props.teamName} 活动
      </span>
      <span className={styles.headActions ?? ''}>
        <Button
          type="text"
          shape="circle"
          className={styles.iconButton ?? ''}
          data-team-sections=""
          aria-label={props.sectionsOpen ? '折叠全部分区' : '展开全部分区'}
          icon={props.sectionsOpen ? <ChevronsDownUp size={14} /> : <ChevronsUpDown size={14} />}
          onClick={props.onToggleSections}
        />
        <Button
          type="text"
          shape="circle"
          className={styles.iconButton ?? ''}
          data-team-collapse=""
          aria-label={`收起${PANEL_NAME}`}
          icon={<ChevronRight size={14} />}
          onClick={props.onCollapse}
        />
      </span>
    </div>
  );
}

/** 三格统计。**每一格自己报自己的数**，屏幕上是一行灰色小字。 */
function TeamStatsRow(props: { members: number; done: number; total: number; unread: number }) {
  return (
    <div className={styles.stats ?? ''}>
      <span className={styles.stat ?? ''} data-team-stat="members" data-value={props.members}>
        {props.members} 位成员
      </span>
      <span className={styles.stat ?? ''}>
        <span data-team-stat="done" data-value={props.done}>
          {props.done}
        </span>
        /
        <span data-team-stat="total" data-value={props.total}>
          {props.total}
        </span>
        &nbsp;已交付
      </span>
      <span className={styles.stat ?? ''} data-team-stat="unread" data-value={props.unread}>
        {props.unread} 条未读
      </span>
    </div>
  );
}

/** 详情卡默认落在哪一项：**正在进行的那一项**，没有就落树上第一项。 */
function defaultTaskOf(tasks: readonly TeamTaskNode[]): TeamTaskNode | undefined {
  return tasks.find((task) => task.phase === 'active') ?? tasks[0];
}

export function TeamActivityPanel(props: {
  card: SummonCard;
  tree: readonly WorkItemView[];
  board?: TeamBoardData | undefined;
}) {
  const board = props.board;
  const unread = board === undefined ? 0 : unreadCountOf(board.entries, board.cursor);
  const view = teamActivityViewOf({ card: props.card, tree: props.tree, unread });
  const narrow = useIsNarrowViewport(NARROW_BREAKPOINT_PX);
  const [expanded, setExpanded] = useState(false);
  const [wideCollapsed, setWideCollapsed] = useState(false);
  const [rosterOpen, setRosterOpen] = useState(true);
  const [dagOpen, setDagOpen] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

  /**
   * 点一下滚到转录那一行。**第三档降级要留一条看得见的反馈**——那一项可能还没开工
   * （成员行还不存在）、也可能已经被转录的渲染窗口挤出去，两种都不该静默失败。
   */
  const navigate = (rowId: string | undefined) => {
    if (rowId === undefined) {
      return;
    }
    setMissing(navigateToDockTarget(rowId) === 'missing');
  };

  if (wideCollapsed || (narrow && !expanded)) {
    return (
      <Button
        type="default"
        className={styles.badge ?? ''}
        data-team-activity-badge=""
        aria-label={`展开${PANEL_NAME}：${view.teamName}`}
        icon={<Users size={16} />}
        onClick={() => {
          setWideCollapsed(false);
          setExpanded(true);
        }}
      >
        <span className={styles.badgeLabel ?? ''}>{view.teamName}</span>
      </Button>
    );
  }

  const selectedTask =
    view.tasks.find((task) => task.workId === selected) ?? defaultTaskOf(view.tasks);

  return (
    <aside
      className={styles.panel ?? ''}
      data-team-activity=""
      data-team-id={props.card.id}
      aria-label={PANEL_NAME}
    >
      <TeamPanelHead
        teamName={view.teamName}
        live={view.leader.working > 0}
        sectionsOpen={rosterOpen || dagOpen}
        onToggleSections={() => {
          const next = !(rosterOpen || dagOpen);
          setRosterOpen(next);
          setDagOpen(next);
        }}
        onCollapse={() => {
          if (narrow) {
            setExpanded(false);
            return;
          }
          setWideCollapsed(true);
        }}
      />
      <TeamStatsRow
        members={view.stats.members}
        done={view.stats.done}
        total={view.stats.total}
        unread={view.stats.unread}
      />
      <div className={styles.body ?? ''}>
        <TeamLeaderCard leader={view.leader} />
        <TeamProgressBar view={view} />
        {view.hint === undefined ? null : (
          <div className={styles.hint ?? ''} data-team-hint="" data-hint-kind={view.hint.kind}>
            <span className={styles.hintDot ?? ''} aria-hidden="true" />
            <span className={styles.hintText ?? ''}>{hintTextOf(view.hint)}</span>
          </div>
        )}
        <TeamRoster
          members={view.members}
          open={rosterOpen}
          onToggle={() => setRosterOpen(!rosterOpen)}
          onNavigate={navigate}
        />
        <TeamDag
          tasks={view.tasks}
          open={dagOpen}
          selected={selected}
          onToggle={() => setDagOpen(!dagOpen)}
          onSelect={(workId, rowId) => {
            setSelected(selected === workId ? null : workId);
            navigate(rowId);
          }}
        />
        {selectedTask === undefined ? null : (
          <TeamTaskDetail task={selectedTask} tasks={view.tasks} members={view.members} />
        )}
        {missing ? (
          /*
           * **看得见的反馈，不静默失败**（与通用面板同一条裁决）。第三段（下一步）
           * 故意空着：这一刻界面上确实没有"跳到那条会话去看"的入口，编一句
           * 「请到某处查看」比少说一句更糟。
           */
          <div className={styles.missing ?? ''} data-team-missing="" data-tone="amber">
            该工作项尚未在当前对话记录中出现，可能还未开始执行或已超出显示范围
          </div>
        ) : null}
      </div>
    </aside>
  );
}
