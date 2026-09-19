import { Button, Popover } from 'antd';
import type { ReactNode } from 'react';
import {
  Books,
  CaretDown,
  ChatCircleDots,
  Check,
  CheckCircle,
  CircleNotch,
  Clock,
  FunnelSimple,
  GearSix,
  ListChecks,
  MagnifyingGlass,
  NotePencil,
  Plus,
  SidebarSimple,
  SquaresFour,
  WarningCircle,
} from '@phosphor-icons/react';
import { useMemo, useState, type ComponentType } from 'react';

import { type AppAction, type AppState } from '@/app/composition/app-state.js';
import { type UiSession } from '@/features/conversation/model/index.js';
import { shortcutAriaKeys, shortcutLabel } from '@/features/preferences/index.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { byRecency } from '@/shared/lib/recency.js';
import { CreateWorkspaceModal } from '@/features/workspaces/index.js';
import { APP_VERSION } from '../../shared/lib/version.js';
import brandMark from '../../assets/xiangwai-white-background-mark.png';
import { BrandLockup } from '../../shared/ui/BrandLockup.js';
import styles from '../../shared/ui/sidebar.module.css';
import {
  PRIMARY_NAV,
  SESSION_LIST_LIMIT,
  routeForNav,
  type MainRoute,
  type PrimaryNavId,
} from '../routing/nav.js';
import nav from './nav-item.module.css';
import { TaskCountsLabel, TaskListEmpty } from './SidebarTaskLabel.js';
import { SidebarWorkspaceGroups } from './SidebarWorkspaceGroups.js';
import { SidebarTooltip } from './SidebarTooltip.js';

const NAV_ICONS: Record<PrimaryNavId, ComponentType<{ size?: number }>> = {
  library: Books,
  catalog: SquaresFour,
};

const NAV_LABELS: Record<PrimaryNavId, string> = {
  library: '我的文件',
  catalog: '插件',
};

export function AppSidebar(props: {
  readonly additionalNav?: readonly { id: MainRoute; title: string; icon: ReactNode }[];
  /**
   * **宿主首轮拉取还没回话。**
   *
   * 不给即当作已经回过话了（用例与预览页那些直接渲染侧栏的调用点走的就是这一档）。
   * 它唯一的作用是让「工作区 · 任务」那一行别把"还没问过"写成"一个都没有"。
   */
  readonly loading?: boolean;
  readonly state: AppState;
  readonly dispatch: (action: AppAction) => void;
  readonly workspaces: readonly ListedWorkspace[];
  readonly onNew?: () => void;
  readonly onSelectWorkspace?: (workspaceId: string) => void;
  /** 新建一个空间。**不给即不显示入口**——没有能力就别画按钮。 */
  readonly onCreateWorkspace?: (workspaceId: string, root?: string) => Promise<void> | void;
  readonly onNewInWorkspace?: (workspaceId: string) => void;
  readonly onRenameWorkspace?: (workspaceId: string, name: string) => Promise<void> | void;
  readonly onRemoveWorkspace?: (workspaceId: string) => Promise<void> | void;
  /**
   * 归档一条任务。同样是**不给即不显示入口**。
   *
   * 归档之后它还在不在列表里由宿主说了算（盘上有日志的历史会话仍会被列出来），
   * 因此这里只发出意图，不本地抹掉那一行。
   */
  readonly onArchiveSession?: (sessionId: string) => void;
  /**
   * 在系统文件管理器里打开这个工作区的文件夹。**不给即不显示入口。**
   *
   * 与选中那一下分开：工作区行的主动作是"切到它上面去"，而用户想去看看那个目录里
   * 放着什么时，那两件事都得做得到。
   */
  readonly onRevealWorkspace?: (workspaceId: string) => void;
  readonly onToggleCollapsed?: () => void;
}) {
  const { state, dispatch } = props;
  const [showAllSessions, setShowAllSessions] = useState(false);
  const [tasksCollapsed, setTasksCollapsed] = useState(false);
  const [collapsedTasksOpen, setCollapsedTasksOpen] = useState(false);
  const [phaseFilter, setPhaseFilter] = useState<'all' | UiSession['phase']>('all');
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false);
  const collapsed = state.sidebarCollapsed;
  const loading = props.loading === true;
  const sidebarShortcut = shortcutLabel(state.appShortcuts.toggleSidebar);
  const newTaskShortcut = shortcutLabel(state.appShortcuts.newTask);
  const paletteShortcut = shortcutLabel(state.appShortcuts.openCommandPalette);
  /*
   * **侧栏只按状态筛，按名字找去命令面板。**
   *
   * 从前这里还有一个自己的搜索框，只搜"已经列出来的那几条任务的标题"——而命令面板
   * 搜的是任务、命令、我的文件与工作区，且不受列表截断影响。两个入口并存时，用户在窄的
   * 那个里搜不到东西，不会想到还有宽的那个。
   */
  // 筛选与排序按清单记住：侧栏随根组件每帧重渲，而清单在绝大多数帧上不换身份。
  const matched = useMemo(
    () =>
      state.sessions.filter((session) => phaseFilter === 'all' || session.phase === phaseFilter),
    [state.sessions, phaseFilter],
  );
  /*
   * **新的排最上面，而且截断要留新的那一头。**
   *
   * 列表只显示前 `SESSION_LIST_LIMIT` 条，所以排序错了不只是难看：直接
   * `slice(0, LIMIT)` 截下来的会是最旧的那几条，刚建的任务压根不在列表里。
   * 先排序再截，两步的顺序不能换。
   *
   * 排序键是后台服务带上来的创建时刻（`byRecency`）。此前这里只能做一次反转
   * ——那时协议不带时间，而"内存里的按创建先后、盘上恢复的按 id 字典序"这种
   * 上游顺序一旦被全量重列（归档就会），刚建的任务就掉到了最下面。
   */
  const newestFirst = useMemo(() => byRecency(matched), [matched]);
  const sessions = showAllSessions ? newestFirst : newestFirst.slice(0, SESSION_LIST_LIMIT);
  return (
    <>
      <>
        <nav
          data-sidebar="true"
          data-collapsed={String(collapsed)}
          data-app-version={APP_VERSION}
          className={styles.sider}
        >
          <div className={styles.brandHeader} data-sidebar-brand-header="true">
            {collapsed ? null : <BrandLockup />}
            <div className={styles.tools} data-sidebar-tools="true">
              <SidebarTooltip
                active={collapsed}
                title={`展开侧边栏${sidebarShortcut === '' ? '' : `（${sidebarShortcut}）`}`}
              >
                <Button
                  type="text"
                  data-collapse-sidebar="true"
                  aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
                  aria-keyshortcuts={shortcutAriaKeys(state.appShortcuts.toggleSidebar)}
                  /*
                   * **收起时这一格先是产品标志，指上去才变成展开图标。**
                   *
                   * 侧栏一收，整条栏上就只剩这一枚按钮——它此刻同时是这个产品在屏幕上
                   * 唯一的脸。默认摆展开图标等于把品牌那一格让给了一个功能图标，而
                   * "这里能展开"只有在用户**已经想展开**时才需要说，那一刻他的指针正
                   * 停在上面。
                   *
                   * 两层都渲染、由样式表决定谁可见（`sidebar.module.css` 的
                   * `.toggleFace`）：**不做成 React 的 hover 状态**——那要给每一次
                   * 指针进出都重渲一次按钮，而这件事 CSS 天生就会。
                   *
                   * 展开态一格未动：那时品牌标志在左边的 `BrandLockup` 上，这里只需要
                   * 是个收起按钮。
                   */
                  icon={
                    <span className={styles.toggleFace} data-sidebar-toggle-face="">
                      {/*
                       * 两层各挂一个自己的把手：CSS 模块的类名是哈希，用例拿它断不出
                       * "谁是谁"（实测变异：两层换成同一个类，断类名的用例照样全绿）。
                       */}
                      <img
                        className={styles.toggleMark}
                        data-toggle-layer="mark"
                        src={brandMark}
                        alt=""
                        aria-hidden="true"
                        draggable={false}
                      />
                      <SidebarSimple
                        className={styles.togglePanel}
                        data-toggle-layer="panel"
                        size={16}
                      />
                    </span>
                  }
                  onClick={() => {
                    if (props.onToggleCollapsed !== undefined) {
                      props.onToggleCollapsed();
                      return;
                    }
                    dispatch({ type: 'sidebar', collapsed: !collapsed });
                  }}
                />
              </SidebarTooltip>
              {collapsed ? null : (
                <Button
                  type="text"
                  data-session-search-toggle="true"
                  aria-label="搜索任务、文件与命令"
                  aria-keyshortcuts={shortcutAriaKeys(state.appShortcuts.openCommandPalette)}
                  title={`搜索任务、文件与命令${paletteShortcut === '' ? '' : `（${paletteShortcut}）`}`}
                  icon={<MagnifyingGlass size={16} />}
                  onClick={() => dispatch({ type: 'open-palette' })}
                />
              )}
            </div>
          </div>
          <div className={styles.nav}>
            <SidebarTooltip
              active={collapsed}
              title={`新建任务${newTaskShortcut === '' ? '' : `（${newTaskShortcut}）`}`}
            >
              <Button
                type="text"
                htmlType="button"
                block={!collapsed}
                className={nav.item ?? ''}
                data-nav="new"
                data-active={String(state.route === 'launchpad')}
                data-new-task="true"
                aria-label="新建任务"
                aria-keyshortcuts={shortcutAriaKeys(state.appShortcuts.newTask)}
                icon={
                  <NotePencil size={16} weight={state.route === 'launchpad' ? 'fill' : 'regular'} />
                }
                onClick={() => {
                  props.onNew?.();
                  dispatch({ type: 'route', route: 'launchpad' });
                }}
              >
                {collapsed ? undefined : '新建任务'}
              </Button>
            </SidebarTooltip>
            {PRIMARY_NAV.map((id) => (
              <NavButton
                key={id}
                id={id}
                collapsed={collapsed}
                active={navActive(id, state.route)}
                onClick={() => {
                  dispatch({
                    type: 'route',
                    route: routeForNav(id),
                  });
                }}
              />
            ))}
            {Boolean(props.additionalNav?.length) && (
              <div
                className={styles.pluginNav}
                role="group"
                aria-label="插件扩展"
                data-nav-group="plugins"
                data-collapsed={String(collapsed)}
              >
                {(props.additionalNav ?? []).map((surface) => (
                  <SidebarTooltip active={collapsed} title={surface.title} key={surface.id}>
                    <Button
                      type="text"
                      className={nav.item ?? ''}
                      data-nav-route={surface.id}
                      data-active={String(state.route === surface.id)}
                      aria-label={surface.title}
                      icon={surface.icon}
                      onClick={() => dispatch({ type: 'route', route: surface.id })}
                    >
                      {collapsed ? undefined : surface.title}
                    </Button>
                  </SidebarTooltip>
                ))}
              </div>
            )}
            {/*
             * **折起来时，任务列表得有个够得着的入口。**
             *
             * 折栏之后下面那整段不渲染（见滚动区那条注释），于是"我刚才那个任务在哪"
             * 在折栏状态下一个入口都没有——用户只能先把侧栏展开。折栏是为了省横向
             * 空间，不该顺带少一个功能。
             *
             * **排在常驻导航之后**：这一枚是折栏才出现的补位——插在最前会把常驻项
             * 每次都往下推一格，而它们的位置应当稳定。
             *
             * 浮层里复用 `SessionRow`（不是另画一份列表）：选中态、归档钮、正在跑的
             * 那圈转都在里面，另写一份必然漂移成两个样子。
             */}
            {collapsed ? (
              <Popover
                placement="right"
                trigger={['hover', 'click']}
                destroyOnHidden
                title="任务列表"
                open={collapsedTasksOpen}
                onOpenChange={setCollapsedTasksOpen}
                content={
                  <div className={styles.collapsedTasks} data-collapsed-task-list="true">
                    {loading || hasNoWorkspaceContent(sessions, props.workspaces) ? (
                      <TaskListEmpty loading={loading} />
                    ) : (
                      <SidebarWorkspaceGroups
                        workspaces={props.workspaces}
                        sessions={sessions}
                        currentWorkspaceId={state.workspaceId}
                        currentSessionId={state.currentSessionId}
                        hideEmpty={isTaskFilterActive(phaseFilter)}
                        onSelectWorkspace={props.onSelectWorkspace}
                        onSelectSession={(session) => {
                          selectWorkspaceSession(props, state, dispatch, session);
                          queueMicrotask(() => setCollapsedTasksOpen(false));
                        }}
                        onArchiveSession={props.onArchiveSession}
                      />
                    )}
                  </div>
                }
              >
                <Button
                  type="text"
                  htmlType="button"
                  className={styles.navBtn ?? ''}
                  data-collapsed-tasks="true"
                  aria-label="任务列表"
                  icon={<ListChecks size={16} />}
                />
              </Popover>
            ) : null}
          </div>
          {/*
           * **只有这一段滚。**
           *
           * 此前 `.sider` 自己 `overflow: auto`，任务一多整栏跟着滚——折栏、搜索、
           * 「新建任务」、我的文件、插件、以及底部的「设置」全都滚出视野。那几样是导航，
           * 滚走等于用户要先滚回去才能换个地方。
           *
           * 折起来时里面什么都不渲染，但这一层**照样在**：它是 `flex: 1` 的那一格，
           * 页脚靠它被推到底（`margin-top: auto` 在没有可伸缩兄弟时会失效）。
           */}
          <div className={styles.scroll} data-sidebar-scroll="true">
            {collapsed ? null : (
              <>
                <section className={styles.section}>
                  {/*
                   * **节头吸在滚动区顶上**（样式在 `.sectionTitle`）：它带着展开/收起、
                   * 新建工作区、筛选三个控件，滚走等于这三样要先滚回去才够得着。
                   */}
                  <div className={styles.sectionTitle} data-task-section-head="true">
                    <Button
                      type="text"
                      htmlType="button"
                      className={styles.sectionToggle ?? ''}
                      data-task-section-toggle="true"
                      data-loading={String(loading)}
                      aria-expanded={!tasksCollapsed}
                      aria-busy={loading}
                      onClick={() => setTasksCollapsed((current) => !current)}
                    >
                      {/* 「还没问过」与「问过了确实是空」为什么必须分开，见 `SidebarTaskLabel`。 */}
                      <TaskCountsLabel
                        loading={loading}
                        workspaces={props.workspaces.length}
                        matched={matched.length}
                        total={phaseFilter === 'all' ? undefined : state.sessions.length}
                      />
                      <CaretDown
                        size={14}
                        className={tasksCollapsed ? styles.sectionChevronCollapsed : undefined}
                      />
                    </Button>
                    <WorkspaceCreateButton
                      enabled={props.onCreateWorkspace !== undefined}
                      onClick={() => setCreateWorkspaceOpen(true)}
                    />
                    <Popover
                      placement="bottomLeft"
                      trigger="click"
                      content={
                        <div className={styles.taskFilters} data-task-filters="true">
                          {SESSION_FILTERS.map((filter) => {
                            const Icon = filter.Icon;
                            const active = phaseFilter === filter.value;
                            return (
                              <Button
                                key={filter.value}
                                type="text"
                                size="small"
                                block
                                icon={<Icon size={14} />}
                                data-task-filter={filter.value}
                                data-active={String(active)}
                                data-tone={filter.tone}
                                aria-pressed={active}
                                onClick={() => {
                                  setPhaseFilter(filter.value);
                                  setShowAllSessions(false);
                                }}
                              >
                                <span className={styles.filterLabel}>{filter.label}</span>
                                {active ? <Check className={styles.filterCheck} size={14} /> : null}
                              </Button>
                            );
                          })}
                        </div>
                      }
                    >
                      <Button
                        type="text"
                        size="small"
                        className={styles.sectionAction ?? ''}
                        aria-label="筛选任务状态"
                        title="筛选任务状态"
                        data-session-filter-toggle="true"
                        data-filter-active={String(phaseFilter !== 'all')}
                        icon={<FunnelSimple size={14} />}
                      />
                    </Popover>
                  </div>
                  {tasksCollapsed ? null : (
                    <div className={styles.taskSectionBody}>
                      {phaseFilter !== 'all' && sessions.length === 0 ? (
                        <div className={styles.searchEmpty}>当前筛选条件下没有任务</div>
                      ) : null}
                      <SidebarWorkspaceGroups
                        workspaces={props.workspaces}
                        sessions={sessions}
                        currentWorkspaceId={state.workspaceId}
                        currentSessionId={state.currentSessionId}
                        hideEmpty={isTaskFilterActive(phaseFilter)}
                        onSelectWorkspace={props.onSelectWorkspace}
                        onSelectSession={(session) => {
                          selectWorkspaceSession(props, state, dispatch, session);
                        }}
                        onNewTask={props.onNewInWorkspace}
                        onArchiveSession={props.onArchiveSession}
                        onRevealWorkspace={props.onRevealWorkspace}
                        onRenameWorkspace={props.onRenameWorkspace}
                        onRemoveWorkspace={props.onRemoveWorkspace}
                      />
                      {matched.length > SESSION_LIST_LIMIT && !showAllSessions ? (
                        <Button
                          type="text"
                          htmlType="button"
                          block
                          className={styles.row ?? ''}
                          data-session-more="true"
                          onClick={() => {
                            setShowAllSessions(true);
                          }}
                        >
                          查看更多
                        </Button>
                      ) : null}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
          <div className={styles.footer}>
            <SidebarTooltip active={collapsed} title="设置">
              <Button
                type="text"
                data-open-settings="true"
                aria-label="设置"
                icon={
                  <GearSix size={16} weight={state.route === 'settings' ? 'fill' : 'regular'} />
                }
                onClick={() => {
                  dispatch({ type: 'open-settings' });
                }}
              >
                {collapsed ? undefined : '设置'}
              </Button>
            </SidebarTooltip>
          </div>
        </nav>
      </>
      <WorkspaceCreateDialog
        open={createWorkspaceOpen}
        onClose={() => setCreateWorkspaceOpen(false)}
        onConfirm={props.onCreateWorkspace}
      />
    </>
  );
}

function WorkspaceCreateButton(props: { readonly enabled: boolean; readonly onClick: () => void }) {
  if (!props.enabled) {
    return null;
  }
  return (
    <Button
      type="text"
      size="small"
      className={styles.sectionAction ?? ''}
      data-create-workspace="true"
      aria-label="新建工作区"
      icon={<Plus size={14} />}
      onClick={props.onClick}
    />
  );
}

function WorkspaceCreateDialog(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onConfirm?: ((workspaceId: string, root?: string) => Promise<void> | void) | undefined;
}) {
  if (props.onConfirm === undefined) {
    return null;
  }
  return <CreateWorkspaceModal {...props} onConfirm={props.onConfirm} />;
}

function hasNoWorkspaceContent(
  sessions: readonly UiSession[],
  workspaces: readonly ListedWorkspace[],
): boolean {
  return sessions.length === 0 && workspaces.length === 0;
}

/**
 * 侧栏此刻有没有在筛。
 *
 * **只剩状态这一档了**：本 change 把侧栏那个搜索框删掉、搜索并进了命令面板（⌘K），
 * 于是原先那个 `needle` 参数恒为空串——留着它等于留一个永远为假的分支。
 */
function isTaskFilterActive(phase: 'all' | UiSession['phase']): boolean {
  return phase !== 'all';
}

function selectWorkspaceSession(
  props: { readonly onSelectWorkspace?: (workspaceId: string) => void },
  state: AppState,
  dispatch: (action: AppAction) => void,
  session: UiSession,
): void {
  if (session.workspaceId !== state.workspaceId) {
    props.onSelectWorkspace?.(session.workspaceId);
  }
  dispatch({ type: 'select-session', sessionId: session.sessionId });
}

function navActive(id: PrimaryNavId, route: MainRoute): boolean {
  /*
   * **「插件」这一格认四个路由**：它自己那个、停在技能档的那个（`skills`），外加
   * 两个旧的——`expert-skills` 与 `workflows` 现在也都落在这一页上
   * （`topos-agent-ia` 第 4 步）。落在这一页上就该亮这一格，否则用户会看到一页
   * 内容、而侧栏上一个亮的都没有。
   */
  if (id === 'catalog') {
    return (
      route === 'connectors' ||
      route === 'skills' ||
      route === 'expert-skills' ||
      route === 'workflows'
    );
  }
  return routeForNav(id) === route;
}

function NavButton(props: {
  id: PrimaryNavId;
  active: boolean;
  collapsed: boolean;
  onClick: () => void;
}) {
  const Icon = NAV_ICONS[props.id];
  const label = NAV_LABELS[props.id];
  return (
    <SidebarTooltip active={props.collapsed} title={label}>
      <Button
        type="text"
        htmlType="button"
        block={!props.collapsed}
        className={nav.item ?? ''}
        data-nav={props.id}
        data-active={String(props.active)}
        aria-label={label}
        icon={<Icon size={16} />}
        onClick={props.onClick}
      >
        {props.collapsed ? undefined : label}
      </Button>
    </SidebarTooltip>
  );
}

const SESSION_FILTERS: readonly {
  value: 'all' | UiSession['phase'];
  label: string;
  Icon: ComponentType<{ size?: number }>;
  tone: 'slate' | 'blue' | 'amber' | 'rose' | 'green';
}[] = [
  { value: 'all', label: '全部状态', Icon: FunnelSimple, tone: 'slate' },
  { value: 'running', label: '进行中', Icon: CircleNotch, tone: 'blue' },
  { value: 'queued', label: '排队中', Icon: Clock, tone: 'blue' },
  { value: 'needs-input', label: '待确认', Icon: ChatCircleDots, tone: 'amber' },
  { value: 'error', label: '失败', Icon: WarningCircle, tone: 'rose' },
  { value: 'idle', label: '可继续', Icon: CheckCircle, tone: 'green' },
];

/**
 * 一行工作区右端那枚「打开文件夹」。
 *
 * **不给回调即整枚不画**（没有能力就别摆按钮，与归档钮同一条），而不是画一个点了
 * 没反应的图标。
 *
 * 按钮是工作区行的**兄弟而不是子元素**：按钮套按钮在 HTML 里非法，且点它会连带
 * 触发切换工作区——用户想看一眼那个目录，结果被切了过去。同理这里要 `stopPropagation`。
 */
/**
 * 一行任务 + 它的归档入口。
 *
 * 归档钮是**任务行的兄弟而不是子元素**：按钮套按钮在 HTML 里非法，且点归档
 * 会连带触发选中那条会话——用户想收起一条跑完的任务，结果被切了过去。
 */
