import {
  AlertCircle,
  Archive,
  Clock,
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
import { APP_VERSION } from './version.js';
import { MentionText } from './MentionText.js';
import nav from './nav-item.module.css';
import styles from './app-sidebar.module.css';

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
   * 上游按时间正序追加，所以直接 `slice(0, LIMIT)` 截下来的是**最旧的**那几条——
   * 刚建的任务压根不在列表里，现象是"新建了一个任务，侧栏里找不着"。那不是排序
   * 难看，是功能坏了。所以先反转再截，两步的顺序不能换。
   *
   * 只做一次反转、不自己编排序键：`UiSession` 上没有时间字段，"新"这件事今天只能
   * 由上游的追加顺序表达。真要按时间排得先让协议把时间带上来。
   */
  const newestFirst = [...matched].reverse();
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
          <div className={styles.tools}>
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
          {collapsed ? null : (
            <div className={styles.brand} data-sidebar-brand="true" data-app-version={APP_VERSION}>
              Topos {APP_VERSION}
            </div>
          )}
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
                    <Button
                      key={workspace.id}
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
    <div className={styles.sessionRow}>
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
