import {
  PLUGIN_SURFACES,
  pluginSurfaceFlush,
  pluginSurfaceLayout,
} from '../routing/plugin-surfaces.js';
import type { ReactNode } from 'react';
import { WifiSlash } from '@phosphor-icons/react';

import {
  isTauriRuntime,
  resolveWindowChrome,
  type TauriGlobals,
} from '../../platform/desktop/window-chrome.js';
import { MentionText } from '../../shared/ui/MentionText.js';
import type { MainRoute } from '../routing/nav.js';
import styles from './app-workbar.module.css';

/** 工作栏只呈现对当前工作有用的上下文。 */
const ROUTE_TITLES: Partial<Record<MainRoute, string>> = {
  assistants: '助理',
  workspaces: '工作区',
  library: '我的文件',
  connectors: '插件',
  /* 同一页，只是停在技能那一档；外加两个落到这一页的旧路由。 */
  skills: '插件',
  'expert-skills': '插件',
  workflows: '插件',
};

/**
 * 悬浮在内容之上的沉浸式工作栏，同时承担无边框窗口的拖拽区域。
 * 外层保留呼吸空间，信息集中在半透明表面中，不再形成横贯窗口的实体工具条。
 */
export function AppWorkbar(props: {
  readonly route: MainRoute;
  readonly connected: boolean;
  readonly threadId?: string;
  readonly threadTitle?: string;
  readonly leading?: ReactNode;
}) {
  if (pluginSurfaceLayout(props.route) === 'workbench') {
    return null;
  }
  const title =
    ROUTE_TITLES[props.route] ??
    PLUGIN_SURFACES.find((surface) => surface.id === props.route)?.title;
  const hasRouteTitle = title !== undefined || props.leading !== undefined;
  const chrome = resolveWindowChrome({
    userAgent: window.navigator.userAgent,
    inTauri: isTauriRuntime(window as unknown as TauriGlobals),
  });
  let windowControlsLayout: 'balanced' | 'end-safe' | 'system' = 'system';
  if (chrome.customWindowControls) {
    windowControlsLayout = hasRouteTitle ? 'end-safe' : 'balanced';
  }
  return (
    <header
      data-testid="workbar"
      data-workbar="immersive"
      data-workbar-layout={hasRouteTitle ? 'pane' : 'conversation'}
      data-connected={String(props.connected)}
      data-window-controls-layout={windowControlsLayout}
      data-tauri-drag-region
      className={styles.bar}
    >
      {chrome.customWindowControls && !hasRouteTitle ? (
        <span
          aria-hidden="true"
          className={styles.windowControlsBalance}
          data-window-controls-balance="true"
          data-tauri-drag-region
        />
      ) : null}
      <div
        className={styles.content}
        data-workbar-content
        data-workbar-content-layout={hasRouteTitle ? 'pane' : 'conversation'}
        data-workbar-content-flush={pluginSurfaceFlush(props.route) ? 'true' : undefined}
        data-tauri-drag-region
      >
        <div className={styles.lead} data-tauri-drag-region>
          {props.leading}
          {title === undefined ? null : (
            <span
              data-testid="workbar-title"
              data-workbar-route={props.route}
              data-tauri-drag-region
              className={styles.title}
            >
              {title}
            </span>
          )}
          {props.connected ? null : (
            <span
              data-testid="workbar-status"
              data-connected="false"
              data-tauri-drag-region
              className={styles.status}
              title="未连接到后台服务"
            >
              <WifiSlash size={13} />
              未连接
            </span>
          )}
        </div>
        {props.threadId === undefined || props.leading !== undefined ? null : (
          <span
            data-workbar-thread="true"
            data-session-id={props.threadId}
            data-thread-title={props.threadTitle ?? ''}
            data-tauri-drag-region
            className={styles.thread}
          >
            <MentionText text={props.threadTitle ?? ''} />
          </span>
        )}
      </div>
      {chrome.customWindowControls ? (
        <span
          aria-hidden="true"
          className={styles.windowControlsBalance}
          data-window-controls-balance="true"
          data-tauri-drag-region
        />
      ) : null}
    </header>
  );
}
