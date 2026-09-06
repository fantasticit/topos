import { Button, Layout, message } from 'antd';
import { useEffect, useState } from 'react';

import { ActiveDock } from './ActiveDock.js';
import { AppSettings } from './AppSettings.js';
import { AppSidebar } from './AppSidebar.js';
import { AppWorkbar } from './AppWorkbar.js';
import { ConnectorsPane, Launchpad } from './AppPanes.js';
import {
  ExplainOverlay,
  LibraryPane,
  openLibraryRow,
  PreviewOverlay,
  type RetrievedPayload,
} from './AppLibrary.js';
import { TranscriptPane } from './AppTranscript.js';
import { WorkspacePane } from './WorkspacePane.js';
import { AutomationRoute } from './AutomationPane.js';
import { ComposerDock } from './ComposerDock.js';
import { ScrollToLatest } from './ScrollToLatest.js';
import { SubmitError } from './SubmitError.js';
import {
  connectorHandlers,
  libraryHandlers,
  sidebarHandlers,
  workspaceRevealProps,
  workbarThreadOf,
} from './app-flows.js';
import type { AutomationEditorContext } from './AutomationPane.js';
import type { AppState } from './app-state.js';
import type { ShellProps } from './app-shell-props.js';
import { listedSkills } from './app-state.js';
import { MAIN_ROUTES } from './nav.js';
import { latestArtifactOf } from './session-artifacts.js';
import { settingsPanelPropsOf } from './settings-panel.js';
import type { AutomationPort } from './use-automation.js';
import { cx } from './cx.js';
import styles from './app-shell.module.css';
import { runInFlight } from './run-phase.js';
import { useAppShortcuts } from './use-app-shortcuts.js';
import { ConversationSearch } from './ConversationSearch.js';
import type { ArtifactExplanation } from './library-explain.js';
import type { LibraryRow } from './live-state.js';
import { useCompactViewport } from './use-compact-viewport.js';

/**
 * 定时任务编辑页要的那几样东西，**全部来自骨架已经拿在手里的 props**。
 *
 * 它不在 `useAutomation` 里装：那个 hook 只认识宿主的 `automation.*`，而工作区、模型、
 * 技能与专家四份清单各有各的取数路径，再取一次就是第二份真相。两个出口（去配模型、
 * 去管理技能）沿用输入框那两处**同样的落点**——同一件事在两个地方跳到两个页面，
 * 是用户最容易判定"这个产品不一致"的那种毛病。
 */
function automationEditorContextOf(props: ShellProps): AutomationEditorContext {
  return {
    workspaces: props.workspaces,
    connectors: props.connectors,
    models: props.models,
    /*
     * **只递技能，专家过滤掉。**
     *
     * 递整份清单时编辑页上会并排出现两颗按钮做**两件不同的事**，而屏幕上没有任何东西
     * 说得出差别：点「技能」，清单里有一行明明白白标着「专家」（`SkillPicker` 自己就
     * 会渲染 `kind === 'expert'` 的行），选中它走 `promptWithSkill` 往提示词里追加一段
     * `@expert{...}` 文本，而旁边「专家」那一格**仍是空的**。用户以为召唤好了，任务跑
     * 起来时那位专家的正文与技能一份都没装——两样都在 `createAgent` 那一刻定死，
     * 一段文本改变不了它们（`AutomationEditor` 的 `AssetRow` 上写着这条裁决）。
     *
     * 过滤器取 `listedSkills`，与输入框那一侧**同一个**（`AppComposer` 在同一份
     * `props.assets` 上走的就是它）：另写一个判据就是第二种"什么算技能"的语义。
     */
    skills: listedSkills(props.assets ?? []),
    summons: [...(props.summon?.experts ?? []), ...(props.summon?.teams ?? [])],
    onConfigureModel: () => {
      props.dispatch({ type: 'open-settings' });
    },
    onManageSkills: () => {
      props.dispatch({ type: 'route', route: 'expert-skills' });
    },
  };
}

/**
 * 整屏的骨架：侧栏、工作栏、正文那几条路由、输入框、设置抽屉。
 *
 * **从 `App.tsx` 里搬出来的**（那时它叫 `Shell`），正文一个字都没改，只多接了编辑页
 * 那一半要的东西。搬的理由是 `App.tsx` 贴着 `max-lines` 的 500 行硬顶（搬走之前是
 * 498），而它同时是装配点——每接一件新东西都得往里加行。骨架这一半不含任何装配决定
 * （它收到的全是已经装好的 props），抽出去零风险，且把余量还给了装配那一半。
 *
 * `automation` **在这里加宽，没有加进 `ShellProps`**：那份类型住在
 * `app-shell-props.ts`，而这一轮另有一条工作线正在实时改那一带的文件。加宽是纯粹的
 * 加法（`ShellProps` 一个字段都没动），且这一格是可选的——不给就退回"说不上来"，
 * 与没接上宿主时看到的是同一屏。
 */
// eslint-disable-next-line complexity -- 应用壳集中编排互斥路由与可选宿主能力。
export function AppShell(props: ShellProps & { readonly automation?: AutomationPort | undefined }) {
  const { state, dispatch } = props;
  const { onNew } = props;
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  const compactViewport = useCompactViewport();
  const [compactSidebarOpen, setCompactSidebarOpen] = useState(false);
  const [transcriptPreview, setTranscriptPreview] = useState<{
    readonly sessionId: string | null;
    readonly item: RetrievedPayload & { id: string; name: string };
  } | null>(null);
  const [transcriptExplanation, setTranscriptExplanation] = useState<{
    readonly sessionId: string | null;
    readonly value: ArtifactExplanation;
  } | null>(null);
  const visiblePreview = visibleTranscriptPreview(
    transcriptPreview,
    state.currentSessionId,
    state.route,
  );
  const activeExplanation = sessionValue(transcriptExplanation, state.currentSessionId);
  const sidebarCollapsed = compactViewport ? !compactSidebarOpen : state.sidebarCollapsed;
  const sidebarState =
    sidebarCollapsed === state.sidebarCollapsed ? state : { ...state, sidebarCollapsed };
  const openTranscriptArtifact = (id: string) => {
    const sessionId = state.currentSessionId;
    const item = libraryItemOf(id, props.library);
    void openLibraryRow(
      item,
      {
        onRetrieve: props.onRetrieve,
        ...(props.actions === undefined ? {} : { onExplain: props.actions.explainArtifact }),
      },
      (value) => setTranscriptPreview(value === null ? null : { sessionId, item: value }),
      (value) => setTranscriptExplanation(value === null ? null : { sessionId, value }),
    );
  };
  const [searchOpen, setSearchOpen] = useState(false);
  useAppShortcuts({
    state,
    dispatch,
    onNew: () => {
      setCompactSidebarOpen(false);
      onNew();
    },
    toggleSidebar: () => {
      if (compactViewport) {
        setCompactSidebarOpen((open) => !open);
      } else {
        dispatch({ type: 'sidebar', collapsed: !state.sidebarCollapsed });
      }
    },
    onFind: () => {
      if (state.route === 'transcript') {
        setSearchOpen(true);
      }
    },
    onArtifacts: () => {
      if (visiblePreview !== null) {
        setTranscriptPreview(null);
        return;
      }
      const artifact = latestArtifactOf(props.library, state.currentSessionId);
      if (artifact === undefined) {
        // 按键已经被 preventDefault 吃掉，这里不出声就等于快捷键坏了。
        void message.info('还没有可查看的产物文件。任务生成文件后，用这个快捷键即可在此打开。');
        return;
      }
      openTranscriptArtifact(artifact.id);
    },
    onStop: props.onStop,
    busy: runInFlight(props.current?.phase),
  });
  useEffect(() => {
    if (!compactViewport) {
      setCompactSidebarOpen(false);
    }
  }, [compactViewport]);
  const composer = (
    <ComposerDock
      state={state}
      dispatch={dispatch}
      placement={props.composerPlacement}
      workspaces={props.workspaces}
      library={props.library}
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
      {...(props.onLoadContextUsage === undefined
        ? {}
        : { onLoadContextUsage: props.onLoadContextUsage })}
      {...workspaceRevealProps(props.actions)}
      {...(props.assets === undefined ? {} : { assets: props.assets })}
      {...(props.actions === undefined ? {} : { actions: props.actions })}
      {...(props.submitError === undefined ? {} : { submitError: props.submitError })}
      {...(props.teamPicker === undefined ? {} : { teamPicker: props.teamPicker })}
      {...(props.summon === undefined ? {} : { summon: props.summon })}
      queue={props.queue}
      workspaceFiles={props.workspaceFiles}
      /*
       * **插件命令进输入框那一路。** 拦下命令的落点只有一个（提交那一下），
       * 而这里是它唯一的入口——不接的话 `AppComposer` 的 `commands` 永远是缺省的
       * 空数组，每一条插件命令都会被判成"未注册"然后原样发给模型，且不报错。
       */
      commands={props.pluginCommands.commands}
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
              <div
                className={styles.workArea}
                data-transcript-preview-open={String(visiblePreview !== null)}
              >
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
                          library={props.library}
                          board={props.board}
                          scrollPaneRef={setPane}
                          onOpenLibrary={() => {
                            dispatch({ type: 'route', route: 'library' });
                          }}
                          onOpenFile={openTranscriptArtifact}
                          {...(props.subagentLog === undefined
                            ? {}
                            : { subagentLog: props.subagentLog })}
                        />
                      ) : null}
                      {state.route === 'library' ? (
                        <LibraryPane
                          items={props.library}
                          onRetrieve={props.onRetrieve}
                          {...libraryHandlers(props.actions)}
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
                      {/*
                       * 编辑页那一半要的东西（工作区、模型、技能、专家，以及"去配模型"
                       * 与"去管理技能"两个出口）**在这里装**：它们全是骨架早就拿在手里
                       * 的 props，而 `useAutomation` 那一侧只认识宿主。
                       */}
                      <AutomationRoute
                        route={state.route}
                        automation={props.automation}
                        editor={automationEditorContextOf(props)}
                      />
                      {state.route === 'connectors' ||
                      state.route === 'expert-skills' ||
                      state.route === 'workflows' ? (
                        <ConnectorsPane
                          key={state.route === 'connectors' ? 'plugins' : 'experts'}
                          page={state.route === 'connectors' ? 'plugins' : 'experts'}
                          skills={props.skills}
                          experts={props.experts}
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
                          {...(props.mcp === undefined ? {} : { mcp: props.mcp })}
                          connectors={props.connectors}
                          onConnectorDraft={(text, workspaceId) => {
                            props.onSelectWorkspace(workspaceId);
                            dispatch({ type: 'workspace', workspaceId });
                            props.dispatch({ type: 'compose-prompt', text });
                            dispatch({ type: 'route', route: 'launchpad' });
                          }}
                          teams={props.teams}
                          {...(props.summon === undefined ? {} : { summon: props.summon })}
                          {...(props.dormantSkills === undefined
                            ? {}
                            : { dormantSkills: props.dormantSkills })}
                          {...(props.onSummonTask === undefined
                            ? {}
                            : { onSummonTask: props.onSummonTask })}
                          /*
                           * 「开发插件」。**交给已有的技能选择那条路**：动作只是把
                           * 那份技能选进输入框，剩下的由 AI 照着技能正文做——包括
                           * 最后那一步安装，它仍然要走加载前的授信确认，不绕。
                           */
                          onDevelopPlugin={(skill) => {
                            props.dispatch({ type: 'compose-skill', skill });
                          }}
                          {...connectorHandlers(props.actions)}
                        />
                      ) : null}
                    </div>
                    {state.route === 'transcript' ? (
                      <>
                        <ScrollToLatest pane={pane} stickKey={props.transcript.lastSeq} />
                        <ActiveDock
                          rows={props.transcript.rows}
                          {...(props.workTree === undefined ? {} : { tree: props.workTree })}
                          /*
                           * **判形态要的两样，递下去让面板自己判**
                           * （`topos-team-orchestration` D7）：这一段带着谁
                           * （`summon.summoned` + 目录里那张团队卡），以及黑板
                           * （未读那一格由它与游标算出来）。
                           *
                           * 判据不放在这里：调用点只知道"现在该不该摆活动面板"，
                           * 它没有理由知道"活动面板有两种"。挪上来的话，将来多一种
                           * 形态要同时改两个文件，而漏改的那一处不报错——它只是
                           * 永远走通用那条路。
                           */
                          {...(props.summon === undefined ? {} : { summon: props.summon })}
                          board={props.board}
                        />
                      </>
                    ) : null}
                  </div>
                  {composer}
                </div>
                {visiblePreview === null ? null : (
                  <div className={styles.previewColumn}>
                    <PreviewOverlay
                      item={visiblePreview}
                      metadata={props.library.find((item) => item.id === visiblePreview.id)}
                      {...(props.actions === undefined
                        ? {}
                        : { onReveal: props.actions.revealArtifact })}
                      onClose={() => setTranscriptPreview(null)}
                    />
                  </div>
                )}
              </div>
            )}
          </main>
        </Layout>
      </Layout>
      {searchOpen ? (
        <ConversationSearch rows={props.transcript.rows} onClose={() => setSearchOpen(false)} />
      ) : null}
      {state.overlay === 'settings' ? (
        <AppSettings {...settingsPanelPropsOf(state, dispatch, props)} />
      ) : null}
      {activeExplanation === null ? null : (
        <ExplainOverlay
          explained={activeExplanation}
          onClose={() => setTranscriptExplanation(null)}
        />
      )}
      <span data-main-routes={MAIN_ROUTES.join(',')} hidden />
    </div>
  );
}

function libraryItemOf(id: string, library: readonly LibraryRow[]): LibraryRow {
  return (
    library.find((item) => item.id === id) ?? {
      id,
      name: id,
      kind: 'other',
      status: 'available',
      bytes: 0,
      createdAt: 0,
      mediaType: 'application/octet-stream',
      sessionId: '',
    }
  );
}

function visibleTranscriptPreview(
  preview: {
    readonly sessionId: string | null;
    readonly item: RetrievedPayload & { id: string; name: string };
  } | null,
  sessionId: string | null,
  route: AppState['route'],
) {
  return route === 'transcript' ? sessionValue(preview, sessionId) : null;
}

function sessionValue<T>(
  entry: { readonly sessionId: string | null; readonly item?: T; readonly value?: T } | null,
  sessionId: string | null,
): T | null {
  if (entry === null || entry.sessionId !== sessionId) {
    return null;
  }
  return entry.item ?? entry.value ?? null;
}
