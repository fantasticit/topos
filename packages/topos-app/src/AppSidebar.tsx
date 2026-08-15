import {
  AlertCircle,
  Bot,
  Clock,
  Library,
  Loader,
  MessageCircleQuestion,
  PanelLeft,
  Plus,
  Search,
  Settings,
} from 'lucide-react';
import { useState, type ComponentType } from 'react';
import { Button, Input } from 'antd';

import type { AppAction, AppState, UiSession } from './app-state.js';
import type { ListedWorkspace } from './live-state.js';
import {
  PRIMARY_NAV,
  SESSION_LIST_LIMIT,
  routeForNav,
  type MainRoute,
  type PrimaryNavId,
} from './nav.js';
import { APP_VERSION } from './version.js';
import nav from './nav-item.module.css';
import styles from './app-sidebar.module.css';

const NAV_ICONS: Record<PrimaryNavId, ComponentType<{ size?: number }>> = {
  new: Plus,
  assistant: Bot,
  library: Library,
};

const NAV_LABELS: Record<PrimaryNavId, string> = {
  new: '新建任务',
  assistant: '助理',
  library: '资料库',
};

export function AppSidebar(props: {
  readonly state: AppState;
  readonly dispatch: (action: AppAction) => void;
  readonly workspaces: readonly ListedWorkspace[];
  readonly onNew?: () => void;
  readonly onSelectWorkspace?: (workspaceId: string) => void;
  /** 新建一个空间。**不给即不显示入口**——没有能力就别画按钮。 */
  readonly onCreateWorkspace?: (workspaceId: string) => void;
}) {
  const { state, dispatch } = props;
  const [showAllSessions, setShowAllSessions] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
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
  const sessions = showAllSessions ? matched : matched.slice(0, SESSION_LIST_LIMIT);
  const spaces =
    props.workspaces.length === 0 && state.workspaceId !== ''
      ? [{ id: state.workspaceId, name: state.workspaceId }]
      : props.workspaces;
  return (
    <nav data-sidebar="true" data-collapsed={String(collapsed)} className={styles.sider}>
      <div className={styles.tools}>
        <Button
          type="text"
          data-collapse-sidebar="true"
          aria-label="折栏"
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
      <div className={styles.brand} data-app-version={APP_VERSION}>
        Topos {APP_VERSION}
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
      <div className={styles.nav}>
        {PRIMARY_NAV.map((id) => (
          <NavButton
            key={id}
            id={id}
            collapsed={collapsed}
            active={navActive(id, state.route)}
            onClick={() => {
              if (id === 'new') {
                props.onNew?.();
              }
              dispatch({
                type: 'route',
                route: routeForNav(id, state.currentSessionId),
              });
            }}
          />
        ))}
      </div>
      {collapsed ? null : (
        <>
          <section className={styles.section}>
            <div className={styles.sectionTitle}>任务 ({matched.length})</div>
            {sessions.map((session) => (
              <SessionButton
                key={session.sessionId}
                session={session}
                current={session.sessionId === state.currentSessionId}
                onClick={() => {
                  dispatch({ type: 'select-session', sessionId: session.sessionId });
                }}
              />
            ))}
            {matched.length > SESSION_LIST_LIMIT && !showAllSessions ? (
              <button
                type="button"
                className={styles.row}
                data-session-more="true"
                onClick={() => {
                  setShowAllSessions(true);
                }}
              >
                查看更多
              </button>
            ) : null}
          </section>
          <section className={styles.section}>
            <div className={styles.sectionTitle}>
              空间 ({spaces.length})
              {props.onCreateWorkspace === undefined ? null : (
                <button
                  type="button"
                  data-create-workspace="true"
                  aria-label="新建空间"
                  title="新建空间"
                  className={styles.sectionAction}
                  onClick={() => {
                    // 名字由用户给：一个自动编号的空间过两天他自己也认不出是哪个。
                    const name = window.prompt('新空间的名字');
                    if (name !== null && name.trim() !== '') {
                      props.onCreateWorkspace?.(name.trim());
                    }
                  }}
                >
                  <Plus size={13} />
                </button>
              )}
            </div>
            {spaces.map((workspace) => (
              <button
                key={workspace.id}
                type="button"
                className={styles.row}
                data-space={workspace.id}
                data-current={String(workspace.id === state.workspaceId)}
                onClick={() => {
                  props.onSelectWorkspace?.(workspace.id);
                  dispatch({ type: 'workspace', workspaceId: workspace.id });
                }}
              >
                {workspace.name}
              </button>
            ))}
          </section>
        </>
      )}
      <div className={styles.footer}>
        <span data-local-user="true" className={styles.user}>
          本地
        </span>
        <Button
          type="text"
          data-open-settings="true"
          icon={<Settings size={16} />}
          onClick={() => {
            dispatch({ type: 'open-settings' });
          }}
        >
          {collapsed ? null : '设置'}
        </Button>
      </div>
    </nav>
  );
}

function navActive(id: PrimaryNavId, route: MainRoute): boolean {
  if (id === 'new') {
    return route === 'launchpad';
  }
  if (id === 'assistant') {
    return route === 'transcript';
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
    <button
      type="button"
      className={nav.item}
      data-nav={props.id}
      data-icon="lucide"
      data-active={String(props.active)}
      onClick={props.onClick}
    >
      <Icon size={16} />
      {props.collapsed ? null : <span>{label}</span>}
    </button>
  );
}

const STATUS_META: Record<
  Exclude<UiSession['phase'], 'idle'>,
  { readonly Icon: ComponentType<{ size?: number }>; readonly label: string }
> = {
  'needs-input': { Icon: MessageCircleQuestion, label: '待确认' },
  error: { Icon: AlertCircle, label: '出错了' },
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

function SessionButton(props: { session: UiSession; current: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className={styles.row}
      data-session={props.session.sessionId}
      data-phase={props.session.phase}
      data-needs-input={String(props.session.phase === 'needs-input')}
      data-current={String(props.current)}
      data-session-title={props.session.preview ?? props.session.sessionId}
      onClick={props.onClick}
    >
      <span className={styles.rowLabel}>{props.session.preview ?? props.session.sessionId}</span>
      <SessionStatus session={props.session} />
    </button>
  );
}
