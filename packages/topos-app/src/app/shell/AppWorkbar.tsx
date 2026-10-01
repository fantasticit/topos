import { PLUGIN_SURFACES } from '../routing/plugin-surfaces.js';
import type { ReactNode } from 'react';
import { FlowArrow, SidebarSimple, WifiSlash } from '@phosphor-icons/react';
import { Button, Tooltip } from 'antd';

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

const PLUGIN_PAGE_ROUTES: ReadonlySet<MainRoute> = new Set([
  'connectors',
  'skills',
  'expert-skills',
  'workflows',
]);

/** 工作区第二层标题行：任务标题留在主列，右侧预览拥有自己的同级标题。 */
export function AppWorkbar(props: {
  readonly route: MainRoute;
  readonly connected: boolean;
  readonly threadId?: string;
  readonly threadTitle?: string;
  readonly leading?: ReactNode;
  readonly inspectorOpen?: boolean;
  readonly onToggleInspector?: () => void;
  readonly trajectoryOpen?: boolean | undefined;
  readonly onToggleTrajectory?: (() => void) | undefined;
}) {
  /*
   * **页标题只有一个主人，就是这条栏。**
   *
   * 这里从前对 `layout: 'workbench'` 那一档直接 `return null`，理由是“自带工作台导航的
   * 插件不重复呈现普通页面工作栏”——那时智能体页确实自带一条面包屑 + 竖排导航的
   * 顶栏。**那条顶栏已经没了**（`topos-agent-page-tabs` D3 / D4，换成了“标题 + 横向页签”，
   * 与插件页逐字同形），于是那一页只好自己画一个 `<h1>`：全仓因此有了两份页标题实现、
   * 两种标签（`<span>` 与 `<h1>`，后者带着 UA 的 margin 与字重）。字号对齐过一次，
   * 用户仍看得出不一样——**一件事有两个主人就一定会漂**。
   *
   * 现在两档都走这一条：标题、拖拽区与窗口控件的让位都在这一处。工作台布局仍可供
   * 真正需要固定内层框架的插件使用；智能体页已经回到普通页面布局，与插件页共用正文
   * 页边距和滚动范围。无论正文采用哪种布局，**标题都只由这里负责**。
   */
  const title =
    ROUTE_TITLES[props.route] ??
    PLUGIN_SURFACES.find((surface) => surface.id === props.route)?.title;
  const hasRouteTitle = title !== undefined || props.leading !== undefined;
  const workbarSurface = PLUGIN_PAGE_ROUTES.has(props.route) ? 'plugins' : undefined;
  const trajectoryLabel = props.trajectoryOpen ? '关闭轨迹' : '打开轨迹';
  const inspectorLabel = props.inspectorOpen ? '收起侧边栏' : '打开侧边栏';
  const hasActions =
    props.onToggleTrajectory !== undefined || props.onToggleInspector !== undefined;
  return (
    <header
      data-testid="workbar"
      data-workbar="immersive"
      data-workbar-layout={hasRouteTitle ? 'pane' : 'conversation'}
      data-workbar-surface={workbarSurface}
      data-connected={String(props.connected)}
      data-window-controls-layout="content"
      data-tauri-drag-region
      className={styles.bar}
    >
      <div
        className={styles.content}
        data-workbar-content
        data-workbar-content-layout={hasRouteTitle ? 'pane' : 'conversation'}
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
        {props.threadId === undefined ? null : (
          <span
            data-workbar-thread="true"
            data-session-id={props.threadId}
            data-thread-title={props.threadTitle ?? ''}
            data-tauri-drag-region
            className={styles.thread}
          >
            {props.leading === undefined ? (
              <span className={styles.threadTitle}>
                <MentionText text={props.threadTitle ?? ''} />
              </span>
            ) : null}
          </span>
        )}
        {hasActions ? (
          <div className={styles.actions} data-workbar-actions="true">
            {props.onToggleTrajectory === undefined ? null : (
              <Tooltip title={trajectoryLabel} placement="bottom">
                <Button
                  type="text"
                  htmlType="button"
                  className={styles.workbarButton ?? ''}
                  data-trajectory-toggle="true"
                  aria-label={trajectoryLabel}
                  aria-pressed={props.trajectoryOpen ?? false}
                  onClick={props.onToggleTrajectory}
                >
                  <FlowArrow size={18} />
                </Button>
              </Tooltip>
            )}
            {props.onToggleInspector === undefined ? null : (
              <Tooltip title={inspectorLabel} placement="bottom">
                <Button
                  type="text"
                  htmlType="button"
                  className={styles.workbarButton ?? ''}
                  data-inspector-toggle="true"
                  aria-label={inspectorLabel}
                  aria-pressed={props.inspectorOpen ?? false}
                  onClick={props.onToggleInspector}
                >
                  <SidebarSimple size={18} />
                </Button>
              </Tooltip>
            )}
          </div>
        ) : null}
      </div>
    </header>
  );
}
