import { Button, Layout } from 'antd';
import { useEffect, useState } from 'react';

import { AppSettings } from './AppSettings.js';
import { AppSidebar } from './AppSidebar.js';
import { AppWorkbar } from './AppWorkbar.js';
import { ConnectorsPane, Launchpad } from './AppPanes.js';
import { PluginActivityOutlet } from './PluginTranscriptLayout.js';
import { TranscriptPane } from './AppTranscript.js';
import { WorkspacePane } from './WorkspacePane.js';
import { PluginRouteOutlet } from './ui-extensions.js';
import { ComposerDock } from './ComposerDock.js';
import { ScrollToLatest } from './ScrollToLatest.js';
import { SubmitError } from './SubmitError.js';
import {
  connectorHandlers,
  sidebarHandlers,
  workspaceRevealProps,
  workbarThreadOf,
} from './app-flows.js';
import type { ShellProps } from './app-shell-props.js';
import { MAIN_ROUTES } from './nav.js';
import { settingsPanelPropsOf } from './settings-panel.js';
import { cx } from './cx.js';
import styles from './app-shell.module.css';
import { shortcutMatches } from './app-shortcuts.js';
import { useCompactViewport } from './use-compact-viewport.js';

/**
 * 整屏的骨架：侧栏、工作栏、正文那几条路由、输入框、设置抽屉。
 *
 * **从 `App.tsx` 里搬出来的**（那时它叫 `Shell`），正文一个字都没改，只多接了编辑页
 * 那一半要的东西。搬的理由是 `App.tsx` 贴着 `max-lines` 的 500 行硬顶（搬走之前是
 * 498），而它同时是装配点——每接一件新东西都得往里加行。骨架这一半不含任何装配决定
 * （它收到的全是已经装好的 props），抽出去零风险，且把余量还给了装配那一半。
 *
 */
// eslint-disable-next-line complexity -- 应用壳集中编排互斥路由与可选宿主能力。
export function AppShell(props: ShellProps) {
  const { state, dispatch } = props;
  const { onNew } = props;
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  const compactViewport = useCompactViewport();
  const [compactSidebarOpen, setCompactSidebarOpen] = useState(false);
  const [sidePanelOpen, setSidePanelOpen] = useState(false);
  const sidebarCollapsed = compactViewport ? !compactSidebarOpen : state.sidebarCollapsed;
  const sidebarState =
    sidebarCollapsed === state.sidebarCollapsed ? state : { ...state, sidebarCollapsed };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) {
        return;
      }
      if (shortcutMatches(state.appShortcuts.toggleSidebar, event)) {
        event.preventDefault();
        if (compactViewport) {
          setCompactSidebarOpen((open) => !open);
          return;
        }
        dispatch({ type: 'sidebar', collapsed: !state.sidebarCollapsed });
        return;
      }
      if (shortcutMatches(state.appShortcuts.newTask, event)) {
        event.preventDefault();
        setCompactSidebarOpen(false);
        onNew();
        dispatch({ type: 'route', route: 'launchpad' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [compactViewport, dispatch, onNew, state.appShortcuts, state.sidebarCollapsed]);
  useEffect(() => {
    if (!compactViewport) {
      setCompactSidebarOpen(false);
    }
  }, [compactViewport]);
  useEffect(() => {
    setSidePanelOpen(false);
  }, [state.currentSessionId]);
  const composer = (
    <ComposerDock
      uiServices={props.uiServices}
      state={state}
      dispatch={dispatch}
      placement={props.composerPlacement}
      workspaces={props.workspaces}
      models={props.models}
      currentModelId={props.currentModelId}
      current={props.current}
      lastError={props.lastError}
      onSend={props.onSend}
      onStop={props.onStop}
      onAnswer={props.onAnswer}
      onSelectWorkspace={props.onSelectWorkspace}
      onCreateWorkspace={props.onCreateWorkspace}
      onSelectModel={props.onSelectModel}
      {...(props.onSaveComposerSendShortcut === undefined
        ? {}
        : { onSaveComposerSendShortcut: props.onSaveComposerSendShortcut })}

      {...workspaceRevealProps(props.actions)}
      {...(props.actions === undefined ? {} : { actions: props.actions })}
      {...(props.submitError === undefined ? {} : { submitError: props.submitError })}
      queue={props.queue}
      /*
       * **插件命令进输入框那一路。** 拦下命令的落点只有一个（提交那一下），
       * 而这里是它唯一的入口——不接的话 `AppComposer` 的 `commands` 永远是缺省的
       * 空数组，每一条插件命令都会被判成"未注册"然后原样发给模型，且不报错。
       */
      commands={props.pluginCommands.commands}
      reservedCommandNames={props.pluginCommands.reservedNames}
    />
  );
  // 兜底位置：只在**输入框整个不在场**时才用（设置页、资料库）。输入框在的时候
  // 那句话摆在它旁边（`SubmitError`）——这里是滚动区顶部，长对话里在屏幕之外。
  const error =
    props.composerPlacement === 'hidden' ? <SubmitError message={props.lastError} /> : null;
  return (
    <div
      className={styles.root}
      data-shell="true"
      data-scheme={state.scheme}
      data-host={props.liveConnected ? 'up' : 'down'}
    >
      <Layout hasSider className={styles.frame}>
        <Layout.Sider
          className={styles.responsiveSider}
          data-compact-viewport={String(compactViewport)}
          data-compact-sidebar-open={String(compactSidebarOpen)}
          width={252}
          collapsedWidth={68}
          collapsed={sidebarCollapsed}
          trigger={null}
        >
          <AppSidebar
            uiServices={props.uiServices}
            state={sidebarState}
            dispatch={dispatch}
            workspaces={props.workspaces}
            onNew={props.onNew}
            onSelectWorkspace={props.onSelectWorkspace}
            onCreateWorkspace={props.onCreateWorkspace}
            onToggleCollapsed={() => {
              if (compactViewport) {
                setCompactSidebarOpen((open) => !open);
                return;
              }
              dispatch({ type: 'sidebar', collapsed: !state.sidebarCollapsed });
            }}
            {...sidebarHandlers(props.actions, (sessions) => {
              dispatch({ type: 'sessions', sessions });
            })}
          />
        </Layout.Sider>
        {compactViewport && compactSidebarOpen ? (
          <Button
            type="text"
            htmlType="button"
            className={styles.compactScrim ?? ''}
            aria-label="关闭侧边栏"
            onClick={() => setCompactSidebarOpen(false)}
          />
        ) : null}
        <Layout>
          <main
            className={styles.main}
            data-main={state.route}
            data-session-id={state.currentSessionId ?? ''}
          >
            <AppWorkbar
              route={state.route}
              connected={props.liveConnected}
              {...workbarThreadOf(state.route, props.current)}
            />
            {props.composerPlacement === 'launchpad' ? (
              <div className={cx(styles.body, styles.bodyCentered)} data-scroll-pane="true">
                {error}
                <Launchpad userName={props.userName} />
                {composer}
              </div>
            ) : (
              <div className={styles.workArea}>
                <div className={styles.conversationColumn}>
                  <div className={styles.stage} data-scroll-stage="true">
                    <div
                      className={cx(
                        styles.body,
                        state.route === 'transcript' ? styles.bodyTranscript : undefined,
                      )}
                      {...(state.route === 'transcript' ? {} : { 'data-scroll-pane': 'true' })}
                      ref={state.route === 'transcript' ? undefined : setPane}
                    >
                      {error}
                      {state.route === 'transcript' ? (
                        <TranscriptPane
                          uiServices={props.uiServices}
                          key={props.current?.sessionId ?? 'empty-transcript'}
                          transcript={props.transcript}
                          {...(props.historicalDurations === undefined
                            ? {}
                            : { historicalDurations: props.historicalDurations })}
                          {...(props.historicalFinishedAts === undefined
                            ? {}
                            : { historicalFinishedAts: props.historicalFinishedAts })}
                          {...(props.historicalRunIds === undefined
                            ? {}
                            : { historicalRunIds: props.historicalRunIds })}
                          session={props.current}
                          onSidePanelOpenChange={setSidePanelOpen}
                          scrollPaneRef={setPane}
                        />
                      ) : null}
                      {state.route === 'workspaces' ? (
                        <WorkspacePane
                          workspaces={props.workspaces}
                          sessions={state.sessions}
                          currentId={state.workspaceId}
                          onSelect={(workspaceId) => {
                            props.onSelectWorkspace(workspaceId);
                            dispatch({ type: 'workspace', workspaceId });
                            dispatch({ type: 'route', route: 'workspaces' });
                          }}
                          onCreate={props.onCreateWorkspace}
                          {...(props.actions === undefined
                            ? {}
                            : {
                                onReveal: (workspaceId: string) => {
                                  void props.actions?.revealWorkspace(workspaceId);
                                },
                              })}
                          onStart={() => {
                            props.onNew();
                            dispatch({ type: 'route', route: 'launchpad' });
                          }}
                        />
                      ) : null}
                      <PluginRouteOutlet
                        route={state.route}
                        input={{
                          workspaceId: state.workspaceId,
                          sessionId: state.currentSessionId,
                          parameters: state.routeInput,
                        }}
                        {...(props.uiServices === undefined ? {} : { services: props.uiServices })}
                      />
                      {state.route === 'connectors' || state.route === 'workflows' ? (
                        <ConnectorsPane
                          defaultTab={
                            typeof state.routeInput?.tab === 'string'
                              ? state.routeInput.tab
                              : undefined
                          }
                          uiServices={props.uiServices}
                          workspaceId={state.workspaceId}
                          sessionId={state.currentSessionId ?? undefined}
                          capabilities={props.capabilities}
                          /*
                           * **模型档案摆到这一页上来**：能力卡片上那个「这一块用哪个
                           * 模型」的下拉要它。那条指派从前在「设置 → 模型」的档案卡上，
                           * 于是用户要在两个页面之间来回找同一件事。
                           */
                          models={props.models}
                          kernelPlugins={props.kernelPlugins}
                          /*
                           * **没生效的那些命令摆在插件页上。** 用户装了插件、命令
                           * 没出现，他会来这一页找答案——把答案放在他不会去的地方
                           * 等于没放。
                           */
                          commandRejections={props.pluginCommands.rejected}
                          /*
                           * 「开发插件」。**交给已有的技能选择那条路**：动作只是把
                           * 那份技能选进输入框，剩下的由 AI 照着技能正文做——包括
                           * 最后那一步安装，它仍然要走加载前的授信确认，不绕。
                           */
                          {...connectorHandlers(props.actions)}
                        />
                      ) : null}
                    </div>
                    {state.route === 'transcript' ? (
                      <>
                        <ScrollToLatest pane={pane} stickKey={props.transcript.lastSeq} />
                        {sidePanelOpen ? null : (
                          <PluginActivityOutlet
                            input={{
                              rows: props.transcript.rows,
                              sessionId: state.currentSessionId,
                              workspaceId: state.workspaceId,
                            }}
                            services={props.uiServices}
                          />
                        )}
                      </>
                    ) : null}
                  </div>
                  {composer}
                </div>
              </div>
            )}
          </main>
        </Layout>
      </Layout>
      {state.overlay === 'settings' ? (
        <AppSettings
          {...settingsPanelPropsOf(state, dispatch, props)}
          workspaceId={state.workspaceId}
        />
      ) : null}
      <span data-main-routes={MAIN_ROUTES.join(',')} hidden />
    </div>
  );
}
