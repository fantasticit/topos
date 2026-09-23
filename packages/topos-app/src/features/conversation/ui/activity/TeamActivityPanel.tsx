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
 * ## 抬头是通用词，团队名占第二行——两行都要
 *
 * 参考图的抬头写着别家产品名（`AgentTeams 活动`），第二行才是团队名。**抄一个别家
 * 产品名是不用讨论的错**；而把团队名提到抬头、第二行只剩统计，等于为了躲重复把布局
 * 改了。两条都不做：抬头用**通用词「团队活动」**（它说的是"这块界面是什么"），
 * 团队名照图占第二行（它说的是"这一段带的是谁"）——**两格问的本来就是两个问题**，
 * 重复由通用词解掉，不是由删掉一行解掉。
 *
 * ## 与参考图的两处出入，如实记
 *
 *  1. **右上角两枚按钮各自都是真动作**：一枚把两块分区一起折起来，一枚收起整块面板。
 *     参考图那枚「面板 / 侧栏切换」在 topos 里没有对应物，**摆一枚点了什么都不发生的
 *     按钮比少一枚更糟**（`rules/user-facing-copy.md`：不许指向一个不存在的动作）。
 *  2. **成员卡上没有那枚三点图标**，同一条理由：它背后没有菜单。
 */
import { Button } from 'antd';
import { ArrowsInLineVertical, CaretRight, CaretUpDown, Users } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';

import {
  teamActivityViewOf,
  type TeamHint,
  type TeamTaskNode,
  type TeamTaskPhase,
} from '@/features/conversation/model/activity/team-activity-data.js';
import {
  unreadCountOf,
  type TeamBoardData,
} from '@/features/conversation/model/activity/team-board-data.js';
import type { BackgroundProcessPort } from '@/features/conversation/model/activity/background-processes.js';
import { BackgroundProcessList } from '@/features/conversation/ui/activity/BackgroundProcessList.js';
import { TeamDag } from '@/features/conversation/ui/activity/TeamDag.js';
import { TeamLeaderCard } from '@/features/conversation/ui/activity/TeamLeaderCard.js';
import { TeamRoster } from '@/features/conversation/ui/activity/TeamRoster.js';
import { TeamTaskDetail } from '@/features/conversation/ui/activity/TeamTaskDetail.js';
import {
  NARROW_BREAKPOINT_PX,
  navigateToDockTarget,
  useIsNarrowViewport,
} from '@/features/conversation/ui/activity/dock-shell.js';
import styles from '@/features/conversation/ui/activity/team-activity.module.css';
import { mentionPlainText } from '@/shared/lib/mention.js';
import type { SummonCard } from '@/features/skill-catalog/model/index.js';
import type { WorkItemView } from '@topos/core/protocol';

/**
 * 抬头那一行，也是这块界面在 `aria-label` 里的自称。
 *
 * **通用词，不占用团队名**：团队名照参考图占第二行。两处说的是两件事——这一句答
 * 「这块界面是什么」，第二行答「这一段带的是谁」。
 */
const PANEL_NAME = '团队活动';

/**
 * 提示条那一句。**派生层只回答"是哪一档、指着哪一项"**，措辞归这里——
 * 用例因此断得住结构而不必断文案（`topos/no-presentation-assertion`）。
 *
 * **屏幕上只出短号，完整标题进 `title`**（D8 第二条，与成员卡、详情卡同一套）：
 * 参考图这一格是「t3 等待前置，其余可开工」——一句话里塞进完整标题，它就不再是一句
 * 扫一眼就读完的摘要了。
 */
function hintLinesOf(hint: TeamHint): { text: string; hint: string } {
  if (hint.kind === 'blocked') {
    const suffix = hint.others === 0 ? '' : `等 ${hint.others + 1} 项`;
    const rest =
      hint.movable === 0 ? '，暂无其他可推进的工作项' : `，其余 ${hint.movable} 项不受影响`;
    /*
     * **不预设成因**：这一句由 `phase === 'blocked'` 派生，而受阻有四种成因，其中三种
     * 与前置无关（整段理由在 `PHASE_LABELS` 那份注释里）。此前写「正在等待前置工作项」
     * ——一项在等用户拍板的工作项被说成"在等别的工作项"，那是字面错误。
     *
     * **信息量一个字没少**：它指名道姓说了是哪一项（短号 + `title` 里的完整标题）、
     * 还有几项同样卡着、以及其余几项不受影响。少掉的只是那个它答不上来的「为什么」
     * ——到底卡在什么上，点开那一项滚到转录里那一行就有。
     */
    const tail = `${suffix}受阻${rest}`;
    /*
     * **短号与后面的汉字之间要有一个空格**：`t3正在等待…` 里拉丁字母紧贴汉字读起来像
     * 一个词，而同一个面板的成员卡那行是「正在执行 t1」（有空格）——一屏两种排版。
     *
     * `title` 那一版不补：`「」`本身就是分隔符，再加空格反而多一格。
     * **其余三档检查过，一个短号都不含**（数字后面跟的是中文量词「项」），因此这条
     * 只在这一档。
     */
    return {
      text: `${hint.task.code} ${tail}`,
      hint: `${hint.task.code}「${mentionPlainText(hint.task.title)}」${tail}`,
    };
  }
  // 其余三档一个短号都不含，`text` 与 `hint` 因此逐字相同。
  if (hint.kind === 'running') {
    return { text: `${hint.count} 项工作项进行中`, hint: `${hint.count} 项工作项进行中` };
  }
  if (hint.kind === 'idle') {
    return { text: `${hint.count} 项工作项尚未开始`, hint: `${hint.count} 项工作项尚未开始` };
  }
  /*
   * **「全部工作项已交付」这句话此前会在团队全军覆没那一刻出现**（`hintOf` 的
   * `stopped` 一档没有出口）：同一屏上「0/2 已交付」「已中止 2」，而顶上这句总结全局
   * 的话说活干完了。这一档说的是实话——一件推得动的都没有，而已中止的那几项不会
   * 再往前走。
   */
  if (hint.kind === 'stopped') {
    const line =
      hint.done === 0
        ? `${hint.count} 项工作项已中止，没有可继续推进的工作项`
        : `${hint.done} 项工作项已交付，其余 ${hint.count} 项已中止`;
    return { text: line, hint: line };
  }
  return { text: '全部工作项已交付', hint: '全部工作项已交付' };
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

/** 抬头那一行：通用词 + 活跃指示 + 两枚各自都有真动作的按钮。团队名在下一行。 */
function TeamPanelHead(props: {
  live: boolean;
  sectionsOpen: boolean;
  onToggleSections: () => void;
  onCollapse?: (() => void) | undefined;
}) {
  return (
    <div className={styles.head ?? ''}>
      <span className={styles.title ?? ''} data-team-heading="">
        <span
          className={styles.live ?? ''}
          data-team-live=""
          data-live={props.live ? 'on' : 'off'}
          aria-hidden="true"
        />
        {PANEL_NAME}
      </span>
      <span className={styles.headActions ?? ''}>
        <Button
          type="text"
          shape="circle"
          className={styles.iconButton ?? ''}
          data-team-sections=""
          aria-label={props.sectionsOpen ? '折叠全部分区' : '展开全部分区'}
          icon={props.sectionsOpen ? <ArrowsInLineVertical size={14} /> : <CaretUpDown size={14} />}
          onClick={props.onToggleSections}
        />
        {props.onCollapse === undefined ? null : (
          <Button
            type="text"
            shape="circle"
            className={styles.iconButton ?? ''}
            data-team-collapse=""
            aria-label={`收起${PANEL_NAME}`}
            icon={<CaretRight size={14} />}
            onClick={props.onCollapse}
          />
        )}
      </span>
    </div>
  );
}

/**
 * 第二行，照参考图：**团队展示名（粗体）在左，三格灰色统计在右**。
 *
 * 团队名在这里而不在抬头：抬头那一句答的是「这块界面是什么」，这一行答的是「这一段
 * 带的是谁」——两个问题，两格。**每一格自己报自己的数**。
 */
function TeamStatsRow(props: {
  teamName: string;
  members: number;
  done: number;
  total: number;
  unread: number;
}) {
  return (
    <div className={styles.stats ?? ''}>
      <span
        className={styles.teamName ?? ''}
        data-team-name={props.teamName}
        title={props.teamName}
      >
        {props.teamName}
      </span>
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

/**
 * 算作"在办"的那几档。
 *
 * **正着列，不写成"不等于 done 且不等于 stopped"**：与 `menu-float.ts` 的 `CLIPPING`
 * 同一条理由——将来 `TeamTaskPhase` 多一档时，负向写法会把它默默算进"在办"，
 * 而正着列的那份会在类型上就要求你回来做决定。
 */
const ACTIVE_PHASES: readonly TeamTaskPhase[] = ['active', 'blocked', 'pending'];

/** 详情卡默认落在哪一项：**正在进行的那一项**，没有就落树上第一项。 */
function defaultTaskOf(tasks: readonly TeamTaskNode[]): TeamTaskNode | undefined {
  return tasks.find((task) => task.phase === 'active') ?? tasks[0];
}

export function TeamActivityPanel(props: {
  card: SummonCard;
  tree: readonly WorkItemView[];
  board?: TeamBoardData | undefined;
  /**
   * 后台进程那一节。**与通用形态挂的是同一个组件**（`BackgroundProcessList`），
   * 不是照着抄一份——两处各写一份的后果不是报错，是其中一份哪天被改好了而另一份
   * 没有（`dock-shell.ts` 的文件头记着上一次）。
   *
   * 两种形态由 `ActiveDock` 二选一渲染，因此同一条进程在一屏里不会出现两次。
   */
  background?: BackgroundProcessPort | undefined;
  embedded?: boolean | undefined;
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
   * 这块面板**已经展开过**了——因为有活儿自动展开，或者用户自己点开。
   *
   * 与 `wideCollapsed` 是两件事：那一格记的是"用户收起了它"，这一格记的是"它已经在
   * 屏幕上了"。**分开的理由**：面板一旦开着，关掉它的理由只能是用户自己收起，不能是
   * "活儿正好干完了"——最后一项落终态恰恰是用户最想读名册与黑板的那一刻，那一帧把
   * 面板抽走，等于把他正在读的东西拿开。
   */
  const [opened, setOpened] = useState(false);

  /**
   * 点一下滚到转录那一行。**第三档降级要留一条看得见的反馈**——那一项可能还没开工
   * （成员行还不存在）、也可能已经被转录的渲染窗口挤出去，两种都不该静默失败。
   *
   * **入参不再允许 `undefined`**（评审 finding 4）。此前签名是 `string | undefined`
   * 且缺席时静默 `return`，于是一位一项都没分到的成员照样被渲染成一枚按钮，点它 DOM
   * 一动不动、连那条提示都不出——**而砍掉参考图两枚按钮的理由正是"点了什么都不发生的
   * 按钮比少一枚更糟"**，等于自己造了一批。更糟的是那次静默 `return` 还会把上一次点击
   * 留下的 `missing` 挂在屏幕上，而刚点的这张卡与它毫无关系。
   *
   * 现在没有锚点的那一档由 `TeamRoster` 渲染成**非交互元素**，压根到不了这里。
   *
   * **入参是一串候选，按优先级逐个试**（`TeamTaskNode.anchorRowIds`）：一项在转录里
   * 可能由成员行代表、也可能仍由任务行替它站着，而这两行**按构造互斥**——面板不知道
   * 是哪一种，也不该猜。全试完都没有才是真的定位不到。
   */
  const navigate = (rowIds: readonly string[]) => {
    setMissing(rowIds.every((rowId) => navigateToDockTarget(rowId) === 'missing'));
  };

  /*
   * **面板答的是「现在该做什么」，所以没活儿就不自动摆出来。**
   *
   * 此前它的出现条件只有一条「这一段召唤了团队」：刚把团队召唤出来、一件事都还没派，
   * 它已经占着对话区；全部落终态之后也不退场。而"用户手动收起"这件事只活在组件的
   * state 里——面板因重渲染卸载再挂载时那个状态就没了，屏幕上的现象是"又自己弹开了"。
   *
   * **不自动展开不等于打不开**：徽章留着，点一下名册与黑板照旧看得到（通用面板那一支
   * 在这一档是整个不渲染，两者的差别在于团队名册在两件任务之间仍然有人要看）。
   */
  /*
   * **还在跑的后台进程一样算"有活儿"。** 团里的事都干完了、而一条 `pnpm dev` 还开着
   * 的那一刻，面板仍然该摆出来——那正是用户需要它的时候。不算进来的话，这一节只在
   * 团队恰好还有在跑的工作项时才看得见，而两者毫无关系。
   */
  const busy =
    view.tasks.some((task) => ACTIVE_PHASES.includes(task.phase)) ||
    (props.background?.view.runningCount ?? 0) > 0;
  /*
   * 有活儿而它正开着——把这件事记下来。**只在这里置位，不在渲染里改状态**：
   * 之后活儿干完（`busy` 转假）时，这一格仍然是真，面板因此留在原地。
   */
  useEffect(() => {
    if (busy) {
      setOpened(true);
    }
  }, [busy]);
  /*
   * `busy` 只决定**要不要自动展开**，不决定"能不能继续开着"：后者由 `opened` 记着，
   * 只有用户显式收起才清掉。两者混成一个条件，就是"干完活的一瞬间面板自己关掉"。
   */
  if (!props.embedded && (wideCollapsed || (narrow && !expanded) || (!busy && !opened))) {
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
          setOpened(true);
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
        live={view.leader.working > 0}
        sectionsOpen={rosterOpen || dagOpen}
        onToggleSections={() => {
          const next = !(rosterOpen || dagOpen);
          setRosterOpen(next);
          setDagOpen(next);
        }}
        {...(props.embedded
          ? {}
          : {
              onCollapse: () => {
                // 收起要一并撤掉"它已经开着"那一格，否则下一帧它自己又开回来。
                setOpened(false);
                if (narrow) {
                  setExpanded(false);
                  return;
                }
                setWideCollapsed(true);
              },
            })}
      />
      <TeamStatsRow
        teamName={view.teamName}
        members={view.stats.members}
        done={view.stats.done}
        total={view.stats.total}
        unread={view.stats.unread}
      />
      <div className={styles.body ?? ''}>
        {view.leader.known ? (
          <TeamLeaderCard leader={view.leader} />
        ) : (
          /*
           * **这个团的定义读不出来**（评审 finding 2；成因整段在 `TeamLeaderView.known`）。
           * 摆主理人卡的话，屏幕上是「主理人」四个字后面跟一片空白——而**整块面板没有
           * 一处说得出为什么**。
           *
           * 三段齐（`rules/user-facing-copy.md`）：出了什么事、为什么、去哪儿。
           * 第三段指的是真实存在的那个位置——「插件」页与它下面的「专家团」页签同名，
           * 所以两级各说一遍（那份规则专门写过这个陷阱）。
           */
          <div className={styles.broken ?? ''} data-team-broken="" data-tone="amber">
            {/*
             * **第二句拆两半**：`known === false` 唯一断言得了的是"没有主理人"，
             * 而名册**可能非空**——树上带 `assigneeRef` 的项照样会 fail open 出成员卡
             * （会话先用好的 `TEAM.md` 跑过、之后配置被改坏，就是这一形态）。此前那句
             * 「主理人与成员名单为空」在那一刻紧挨着一行「成员 1」，是屏幕上的假话。
             */}
            {view.members.length === 0
              ? '无法读取该 Agent 小队的定义：主理人与成员名单均为空。'
              : '无法读取该 Agent 小队的主理人：它的配置未能解析出主理人，下面的成员来自本次会话已经产生的执行记录。'}
            请打开「插件」页的「Agent 小队」页签，检查该 Agent 小队的配置后重新召唤。
          </div>
        )}
        <TeamProgressBar view={view} />
        {view.hint === undefined ? null : (
          <div
            className={styles.hint ?? ''}
            data-team-hint=""
            data-hint-kind={view.hint.kind}
            /* 短号当屏解析不了时的退路（依赖图区折叠着的那一刻），见 `hintLinesOf`。 */
            title={hintLinesOf(view.hint).hint}
          >
            <span className={styles.hintDot ?? ''} aria-hidden="true" />
            <span className={styles.hintText ?? ''}>{hintLinesOf(view.hint).text}</span>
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
          onSelect={(workId, rowIds) => {
            setSelected(selected === workId ? null : workId);
            navigate(rowIds);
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
        {props.background === undefined ? null : (
          <BackgroundProcessList view={props.background.view} onStop={props.background.stop} />
        )}
      </div>
    </aside>
  );
}
