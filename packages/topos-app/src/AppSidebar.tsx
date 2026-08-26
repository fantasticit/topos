import {
  AlertCircle,
  Archive,
  CalendarClock,
  Clock,
  FolderOpen,
  LayoutGrid,
  Library,
  ListTodo,
  Loader,
  MessageCircleQuestion,
  PanelLeft,
  Plus,
  Search,
  Settings,
} from 'lucide-react';
import { useState, type ComponentType } from 'react';
import { Button, Input, Popover } from 'antd';

import type { AppAction, AppState, UiSession } from './app-state.js';
import { CreateWorkspaceModal } from './CreateWorkspaceModal.js';
import type { ListedWorkspace } from './live-state.js';
import {
  PRIMARY_NAV,
  SESSION_LIST_LIMIT,
  routeForNav,
  type MainRoute,
  type PrimaryNavId,
} from './nav.js';
import { byRecency } from './session-order.js';
import { APP_VERSION } from './version.js';
import { MentionText } from './MentionText.js';
import nav from './nav-item.module.css';
import styles from './app-sidebar.module.css';
import { BrandLockup } from './BrandLockup.js';

const NAV_ICONS: Record<PrimaryNavId, ComponentType<{ size?: number }>> = {
  library: Library,
  catalog: LayoutGrid,
};

const NAV_LABELS: Record<PrimaryNavId, string> = {
  library: '资料库',
  catalog: '插件',
};

export function AppSidebar(props: {
  readonly state: AppState;
  readonly dispatch: (action: AppAction) => void;
  readonly workspaces: readonly ListedWorkspace[];
  readonly onNew?: () => void;
  readonly onSelectWorkspace?: (workspaceId: string) => void;
  /** 新建一个空间。**不给即不显示入口**——没有能力就别画按钮。 */
  readonly onCreateWorkspace?: (workspaceId: string, root?: string) => void;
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
}) {
  const { state, dispatch } = props;
  const [showAllSessions, setShowAllSessions] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const collapsed = state.sidebarCollapsed;
  const needle = query.trim().toLowerCase();
  const matched = state.sessions.filter((session) => {
    if (needle === '') {
      return true;
    }
    const title = (session.preview ?? session.sessionId).toLowerCase();
    return title.includes(needle);
  });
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
  const newestFirst = byRecency(matched);
  const sessions = showAllSessions ? newestFirst : newestFirst.slice(0, SESSION_LIST_LIMIT);
  const spaces =
    props.workspaces.length === 0 && state.workspaceId !== ''
      ? [{ id: state.workspaceId, name: state.workspaceId }]
      : props.workspaces;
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
              <Button
                type="text"
                data-collapse-sidebar="true"
                aria-label="折叠侧栏"
                icon={<PanelLeft size={16} />}
                onClick={() => {
                  dispatch({ type: 'sidebar', collapsed: !collapsed });
                }}
              />
              {collapsed ? null : (
                <Button
                  type="text"
                  data-session-search-toggle="true"
                  aria-label="搜索会话"
                  icon={<Search size={16} />}
                  onClick={() => {
                    setSearchOpen((open) => !open);
                  }}
                />
              )}
            </div>
          </div>
          {collapsed || !searchOpen ? null : (
            <Input
              allowClear
              data-session-search="true"
              value={query}
              onChange={(event) => {
                setQuery(event.currentTarget.value);
                setShowAllSessions(false);
              }}
            />
          )}
          <div className={styles.compose}>
            <Button
              type="primary"
              htmlType="button"
              block={!collapsed}
              className={styles.composeBtn ?? ''}
              data-nav="new"
              data-new-task="true"
              data-icon="lucide"
              aria-label="新建任务"
              title="新建任务"
              icon={<Plus size={16} />}
              onClick={() => {
                props.onNew?.();
                dispatch({ type: 'route', route: 'launchpad' });
              }}
            >
              {collapsed ? undefined : '新建任务'}
            </Button>
          </div>
          <div className={styles.nav}>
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
            {/*
             * **「定时任务」排在两个常驻去处之后。**
             *
             * 它与「新建任务」是两回事：那颗是"现在开始做一件事"，这一枚是"按时间
             * 自动发起的那些"。两格并列时名字必须分得开，否则用户不知道该点哪个。
             */}
            <AutomationNavButton
              collapsed={collapsed}
              active={state.route === 'automation'}
              onClick={() => {
                dispatch({ type: 'route', route: 'automation' });
              }}
            />
            {/*
             * **折起来时，任务列表得有个够得着的入口。**
             *
             * 折栏之后下面那整段不渲染（见滚动区那条注释），于是"我刚才那个任务在哪"
             * 在折栏状态下一个入口都没有——用户只能先把侧栏展开。折栏是为了省横向
             * 空间，不该顺带少一个功能。
             *
             * **排在导航那两项之后**（资料库 / 插件 / 任务列表）：前两项是常驻的去处，
             * 这一枚是折栏才出现的补位——插在最前会把两个常驻项每次都往下推一格。
             *
             * 浮层里复用 `SessionRow`（不是另画一份列表）：选中态、归档钮、正在跑的
             * 那圈转都在里面，另写一份必然漂移成两个样子。
             */}
            {collapsed ? (
              <Popover
                placement="right"
                trigger="hover"
                content={
                  <div className={styles.collapsedTasks} data-collapsed-task-list="true">
                    {sessions.length === 0 ? (
                      <div className={styles.sectionTitle}>还没有任务</div>
                    ) : (
                      sessions.map((session) => (
                        <SessionRow
                          key={session.sessionId}
                          session={session}
                          current={session.sessionId === state.currentSessionId}
                          onClick={() => {
                            dispatch({ type: 'select-session', sessionId: session.sessionId });
                          }}
                          onArchive={props.onArchiveSession}
                        />
                      ))
                    )}
                  </div>
                }
              >
                <Button
                  type="text"
                  htmlType="button"
                  className={styles.navBtn ?? ''}
                  data-collapsed-tasks="true"
                  data-icon="lucide"
                  aria-label="任务列表"
                  icon={<ListTodo size={16} />}
                />
              </Popover>
            ) : null}
          </div>
          {/*
           * **只有这一段滚。**
           *
           * 此前 `.sider` 自己 `overflow: auto`，任务一多整栏跟着滚——折栏、搜索、
           * 「新建任务」、资料库、插件、以及底部的「设置」全都滚出视野。那几样是导航，
           * 滚走等于用户要先滚回去才能换个地方。
           *
           * 折起来时里面什么都不渲染，但这一层**照样在**：它是 `flex: 1` 的那一格，
           * 页脚靠它被推到底（`margin-top: auto` 在没有可伸缩兄弟时会失效）。
           */}
          <div className={styles.scroll} data-sidebar-scroll="true">
            {collapsed ? null : (
              <>
                <section className={styles.section}>
                  <div className={styles.sectionTitle}>任务 ({matched.length})</div>
                  {sessions.map((session) => (
                    <SessionRow
                      key={session.sessionId}
                      session={session}
                      current={session.sessionId === state.currentSessionId}
                      onClick={() => {
                        dispatch({ type: 'select-session', sessionId: session.sessionId });
                      }}
                      onArchive={props.onArchiveSession}
                    />
                  ))}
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
                </section>
                <section className={styles.section}>
                  <div className={styles.sectionTitle}>
                    工作区 ({spaces.length})
                    {props.onCreateWorkspace === undefined ? null : (
                      <Button
                        type="text"
                        htmlType="button"
                        data-create-workspace="true"
                        aria-label="新建工作区"
                        title="新建工作区"
                        className={styles.sectionAction ?? ''}
                        icon={<Plus size={13} />}
                        onClick={() => {
                          setCreating(true);
                        }}
                      />
                    )}
                  </div>
                  {spaces.map((workspace) => (
                    <div key={workspace.id} className={styles.hoverRow}>
                      <Button
                        type="text"
                        htmlType="button"
                        block
                        className={styles.row ?? ''}
                        data-space={workspace.id}
                        data-current={String(workspace.id === state.workspaceId)}
                        onClick={() => {
                          props.onSelectWorkspace?.(workspace.id);
                          dispatch({ type: 'workspace', workspaceId: workspace.id });
                        }}
                      >
                        {workspace.name}
                      </Button>
                      <RevealWorkspaceButton
                        workspaceId={workspace.id}
                        onReveal={props.onRevealWorkspace}
                      />
                    </div>
                  ))}
                </section>
              </>
            )}
          </div>
          <div className={styles.footer}>
            {collapsed ? null : (
              <span data-local-user="true" className={styles.user}>
                本地
              </span>
            )}
            <Button
              type="text"
              data-open-settings="true"
              aria-label="设置"
              title="设置"
              icon={<Settings size={16} />}
              onClick={() => {
                dispatch({ type: 'open-settings' });
              }}
            >
              {collapsed ? undefined : '设置'}
            </Button>
          </div>
        </nav>
      </>
      {props.onCreateWorkspace === undefined ? null : (
        <CreateWorkspaceModal
          open={creating}
          onClose={() => {
            setCreating(false);
          }}
          onConfirm={(workspaceId) => {
            props.onCreateWorkspace?.(workspaceId);
          }}
        />
      )}
    </>
  );
}

function navActive(id: PrimaryNavId, route: MainRoute): boolean {
  if (id === 'catalog') {
    return route === 'connectors' || route === 'workflows';
  }
  return routeForNav(id) === route;
}

/**
 * 「定时任务」那个去处。
 *
 * ## 为什么它不在 `PRIMARY_NAV` 里
 *
 * 那张表是**一级导航的闭集**，`app.behavior` 里有一条用例逐字钉着它是
 * `['library', 'catalog']`，立那条的裁决是"不把任务/空间/助理做成一级"。「定时任务」
 * 是它旁边的一个去处，不是它的第三项——撑开那个闭集要另走一次裁决，不该由这一轮
 * 顺手做掉。同理它的记号是 `data-nav-route` 而不是 `data-nav`：后者是那个闭集的判据，
 * 混进去会让守着闭集的用例读到一个不属于它的成员。
 *
 * 长相与 `NavButton` 一致（同一份 `nav.item`）：用户看到的是并排的三个去处，
 * 它们在屏幕上本来就该是同一种东西。
 */
function AutomationNavButton(props: { active: boolean; collapsed: boolean; onClick: () => void }) {
  return (
    <Button
      type="text"
      htmlType="button"
      block={!props.collapsed}
      className={nav.item ?? ''}
      data-nav-route="automation"
      data-icon="lucide"
      data-active={String(props.active)}
      aria-label="定时任务"
      title="定时任务"
      icon={<CalendarClock size={16} />}
      onClick={props.onClick}
    >
      {props.collapsed ? undefined : '定时任务'}
    </Button>
  );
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
    <Button
      type="text"
      htmlType="button"
      block={!props.collapsed}
      className={nav.item ?? ''}
      data-nav={props.id}
      data-icon="lucide"
      data-active={String(props.active)}
      aria-label={label}
      title={label}
      icon={<Icon size={16} />}
      onClick={props.onClick}
    >
      {props.collapsed ? undefined : label}
    </Button>
  );
}

const STATUS_META: Record<
  Exclude<UiSession['phase'], 'idle'>,
  { readonly Icon: ComponentType<{ size?: number }>; readonly label: string }
> = {
  'needs-input': { Icon: MessageCircleQuestion, label: '待确认' },
  error: { Icon: AlertCircle, label: '失败' },
  queued: { Icon: Clock, label: '排队中' },
  running: { Icon: Loader, label: '进行中' },
};

export function SessionStatus(props: { session: UiSession }) {
  const phase = props.session.phase;
  if (phase === 'idle') {
    return null;
  }
  const meta = STATUS_META[phase];
  return (
    <span
      data-testid="session-status"
      data-status={phase}
      aria-label={meta.label}
      title={meta.label}
      className={styles.status}
    >
      <meta.Icon size={13} />
    </span>
  );
}

/**
 * 一行工作区右端那枚「打开文件夹」。
 *
 * **不给回调即整枚不画**（没有能力就别摆按钮，与归档钮同一条），而不是画一个点了
 * 没反应的图标。
 *
 * 按钮是工作区行的**兄弟而不是子元素**：按钮套按钮在 HTML 里非法，且点它会连带
 * 触发切换工作区——用户想看一眼那个目录，结果被切了过去。同理这里要 `stopPropagation`。
 */
function RevealWorkspaceButton(props: {
  workspaceId: string;
  onReveal?: ((workspaceId: string) => void) | undefined;
}) {
  if (props.onReveal === undefined) {
    return null;
  }
  const onReveal = props.onReveal;
  return (
    <Button
      type="text"
      htmlType="button"
      className={styles.rowAction ?? ''}
      data-reveal-workspace={props.workspaceId}
      aria-label="打开工作区文件夹"
      title="在文件管理器中打开"
      icon={<FolderOpen size={13} />}
      onClick={(event) => {
        event.stopPropagation();
        onReveal(props.workspaceId);
      }}
    />
  );
}

/**
 * 一行任务 + 它的归档入口。
 *
 * 归档钮是**任务行的兄弟而不是子元素**：按钮套按钮在 HTML 里非法，且点归档
 * 会连带触发选中那条会话——用户想收起一条跑完的任务，结果被切了过去。
 */
function SessionRow(props: {
  session: UiSession;
  current: boolean;
  onClick: () => void;
  onArchive?: ((sessionId: string) => void) | undefined;
}) {
  return (
    <div className={styles.hoverRow}>
      <SessionButton session={props.session} current={props.current} onClick={props.onClick} />
      {props.onArchive === undefined ? null : (
        <Button
          type="text"
          htmlType="button"
          className={styles.rowAction ?? ''}
          data-archive-session={props.session.sessionId}
          aria-label="归档任务"
          title="归档任务"
          icon={<Archive size={13} />}
          onClick={(event) => {
            event.stopPropagation();
            props.onArchive?.(props.session.sessionId);
          }}
        />
      )}
    </div>
  );
}

function SessionButton(props: { session: UiSession; current: boolean; onClick: () => void }) {
  return (
    <Button
      type="text"
      htmlType="button"
      block
      className={styles.row ?? ''}
      data-session={props.session.sessionId}
      data-phase={props.session.phase}
      data-needs-input={String(props.session.phase === 'needs-input')}
      data-current={String(props.current)}
      data-session-title={props.session.preview ?? props.session.sessionId}
      onClick={props.onClick}
    >
      <span className={styles.rowLabel}>
        {/* 理由同顶栏：`@skill{...}` 画成芯片，原始串留在 `data-session-title` 上。 */}
        <MentionText text={props.session.preview ?? props.session.sessionId} />
      </span>
      <SessionStatus session={props.session} />
    </Button>
  );
}
