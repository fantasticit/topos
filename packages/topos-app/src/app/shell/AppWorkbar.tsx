import { useConversationHeader } from '@/features/conversation/index.js';
import { PanelRight as SidebarSimple } from 'lucide-react';
import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import { TaskHeaderTools } from '@/features/conversation/index.js';
import { WifiOff as WifiSlash } from '@topos/ui/icons.js';
import { Button } from '@topos/ui/controls.js';
import { Tooltip } from 'antd';
import type { ReactNode } from 'react';

import { PluginSurfaceIcon } from '@/shared/ui/PluginSurfaceIcon.js';
import { MentionText } from '../../shared/ui/MentionText.js';
import type { MainRoute } from '../routing/nav.js';
import styles from './app-workbar.module.css';

/** 工作栏只呈现对当前工作有用的上下文。 */
const ROUTE_TITLES: Partial<Record<MainRoute, string>> = {
  workspaces: '工作区',
  plugins: '插件',
};

const PLUGIN_PAGE_ROUTES: ReadonlySet<MainRoute> = new Set(['plugins']);

/** 工作区第二层标题行：任务标题留在主列，右侧预览拥有自己的同级标题。 */
export interface WorkbarOverlayAction {
  readonly id: string;
  readonly title: string;
  readonly icon: string;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly label?: string;
  readonly disabled?: boolean;
  readonly disabledReason?: string;
}

/**
 * 插件页内的二级页（topos-plugin-config-subpage 裁决 2）：工作栏左侧出返回按钮，标题位换成面包屑
 * 「<页标题> / <二级页标题>」。标题仍只由工作栏这一处画；`onBack` 同时服务返回按钮与面包屑的上级段。
 */
export interface WorkbarSubpage {
  readonly title: string;
  readonly parentTitle?: string | undefined;
  readonly backLabel?: string | undefined;
  readonly onBack: () => void;
}

export function AppWorkbar(props: {
  readonly route: MainRoute;
  readonly subpage?: WorkbarSubpage | undefined;
  readonly routeTitle?: string | undefined;
  readonly connected: boolean;
  readonly threadId?: string;
  readonly threadTitle?: string;
  readonly leading?: ReactNode;
  readonly hideTaskTools?: boolean;
  readonly inspectorOpen?: boolean;
  readonly onToggleInspector?: () => void;
  readonly overlayActions?: readonly WorkbarOverlayAction[] | undefined;
  /** 右侧动作组最前面的一格（任务窗口的「在主窗口中显示」）。 */
  readonly trailing?: ReactNode;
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
  const header = useConversationHeader();
  const title = ROUTE_TITLES[props.route] ?? props.routeTitle;
  const subpage = props.subpage;
  const hasRouteTitle = title !== undefined || subpage !== undefined;
  const workbarSurface = PLUGIN_PAGE_ROUTES.has(props.route) ? 'plugins' : undefined;
  const inspectorLabel = props.inspectorOpen ? '收起侧边栏' : '打开侧边栏';
  const hasActions =
    props.threadId !== undefined ||
    props.trailing !== undefined ||
    (props.overlayActions?.length ?? 0) > 0 ||
    props.onToggleInspector !== undefined;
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
          {subpage === undefined ? null : (
            <WorkbarBack
              parentTitle={subpage.parentTitle ?? title ?? ''}
              onBack={subpage.onBack}
              label={subpage.backLabel}
            />
          )}
          {props.leading}
          {subpage === undefined ? null : (
            <WorkbarCrumbs
              route={props.route}
              parentTitle={subpage.parentTitle ?? title ?? ''}
              subpage={subpage}
            />
          )}
          {subpage !== undefined || title === undefined ? null : (
            <span
              data-testid="workbar-title"
              data-workbar-route={props.route}
              data-tauri-drag-region
              className={styles.title}
            >
              {title}
            </span>
          )}
          {/*
           * 读屏状态区域常驻（连上时为空）：读屏只播报已有区域里的变化。非页面型插件界面断连时
           * 不各自出说明，靠这里统一表达（UX 断连保留 裁决 2）。
           */}
          <span role="status" className={styles.statusRegion} data-tauri-drag-region>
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
          </span>
        </div>
        {props.threadId === undefined ? null : (
          <span
            data-workbar-thread="true"
            data-session-id={props.threadId}
            data-thread-title={props.threadTitle ?? ''}
            data-tauri-drag-region
            className={styles.thread}
          >
            {/* 普通对话只显示标题，不摆通用对话图标；有身份的对话由 `leading` 自己画。 */}
            {props.leading === undefined ? (
              <span className={styles.threadTitle}>
                <MentionText text={props.threadTitle ?? ''} />
              </span>
            ) : null}
          </span>
        )}
        {hasActions ? (
          <div className={styles.actions} data-workbar-actions="true">
            {props.trailing}
            {props.hideTaskTools ? null : <TaskHeaderTools />}
            <div ref={header.attach} className={styles.actions} />
            {(props.hideTaskTools ? [] : props.overlayActions)?.map((action) => {
              const label = action.label ?? `${action.open ? '关闭' : '打开'}${action.title}`;
              return (
                <Tooltip
                  key={action.id}
                  title={label}
                  placement="bottom"
                  trigger={['hover', 'focus']}
                >
                  <Button
                    type="text"
                    htmlType="button"
                    className={styles.workbarButton ?? ''}
                    data-conversation-overlay-toggle={action.id}
                    aria-label={label}
                    aria-pressed={action.open}
                    disabled={action.disabled ?? false}
                    disabledReason={action.disabledReason}
                    onClick={action.onToggle}
                  >
                    <PluginSurfaceIcon name={action.icon} size={18} />
                  </Button>
                </Tooltip>
              );
            })}
            {props.onToggleInspector === undefined ? null : (
              <Tooltip title={inspectorLabel} placement="bottom" trigger={['hover', 'focus']}>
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

function WorkbarBack(props: {
  readonly parentTitle: string;
  readonly onBack: () => void;
  readonly label?: string | undefined;
}) {
  return (
    <BackButton
      className={styles.back ?? ''}
      data-workbar-back="true"
      aria-label={props.label ?? `返回${props.parentTitle}列表`}
      onClick={props.onBack}
    >
      <span className={styles.backLabel}>{props.label ?? props.parentTitle}</span>
    </BackButton>
  );
}

function WorkbarCrumbs(props: {
  readonly route: MainRoute;
  readonly parentTitle: string;
  readonly subpage: WorkbarSubpage;
}) {
  return (
    <span
      data-testid="workbar-title"
      data-workbar-route={props.route}
      data-tauri-drag-region
      className={styles.crumbs}
    >
      <BackButton
        htmlType="button"
        className={styles.crumbParent ?? ''}
        data-workbar-crumb-parent="true"
        onClick={props.subpage.onBack}
      >
        {props.parentTitle}
      </BackButton>
      <span className={styles.crumbSeparator} aria-hidden>
        /
      </span>
      <span className={styles.crumbCurrent} data-workbar-crumb-current="true" aria-current="page">
        {props.subpage.title}
      </span>
    </span>
  );
}
