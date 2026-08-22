import { ConfigProvider, Layout } from 'antd';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';

import { ActiveDock } from './ActiveDock.js';
import { ComposerDock } from './ComposerDock.js';
import { useTeamPicker } from './use-team-picker.js';
import { useSummon } from './use-summon.js';
import { useDormantSkills } from './use-dormant-skills.js';
import { titledSessions } from './session-title.js';
import { AppTopbar } from './AppTopbar.js';
import { SubmitError } from './SubmitError.js';
import { AppSettings } from './AppSettings.js';
import { useHostActions } from './use-host-actions.js';
import {
  answerOk,
  reportTo,
  composerPlacementOf,
  createLiveSession,
  offlineMessageOf,
  saveModel,
  sendLive,
  submitErrorOf,
  connectorHandlers,
  libraryHandlers,
  retrieveArtifact,
  sidebarHandlers,
  summonTaskHandlerOf,
  topbarThreadOf,
} from './app-flows.js';
import { AppSidebar } from './AppSidebar.js';
import { Onboarding } from './Onboarding.js';
import { useSessionNotifications } from './use-notify.js';
import { missingSteps } from './onboarding-steps.js';
import { ConnectorsPane, Launchpad } from './AppPanes.js';
import { TranscriptPane } from './AppTranscript.js';
import { ScrollToLatest } from './ScrollToLatest.js';
import { LibraryPane } from './AppLibrary.js';
import { applyAppearance } from './appearance.js';
import { antdTheme } from './antd-theme.js';
import './antd-button.css';
import { NATIVE_SKIN, surfaceFromSkin } from './skin.js';
import { surfaceOf } from './theme.js';
import { useAppearanceSync } from './use-appearance-sync.js';
import { useWindowChrome } from './use-window-chrome.js';
import { reduceApp, initialState, type AppState, type LaunchpadAsset } from './app-state.js';
import {
  assetsOf,
  createWorkspace,
  loadWorkspaceScope,
  interruptTurn,
  rememberName,
} from './host-commands.js';
import type { HostBridge } from './host-bridge.js';
import type { ShellProps } from './app-shell-props.js';
import {
  emptyLive,
  reduceLive,
  type LibraryRow,
  type ListedModel,
  type ListedWorkspace,
  type LiveAction,
} from './live-state.js';
import { MAIN_ROUTES } from './nav.js';
import { answeredPartsOf, headRequest } from './pending-request.js';
import { buildPayload } from './slash.js';
import { emptyTranscript, type TranscriptState } from './transcript-model.js';
import { useHostRuntime } from './use-host.js';
import { useDiagnostics } from './use-observability.js';
import { settingsPanelPropsOf } from './settings-panel.js';
import { useTeamBoardRefresh } from './use-team-board.js';
import { cx } from './cx.js';
import styles from './app-shell.module.css';

export interface AppProps {
  readonly assets?: readonly LaunchpadAsset[];
  readonly workspaces?: readonly ListedWorkspace[];
  readonly models?: readonly ListedModel[];
  readonly currentModelId?: string | null;
  readonly library?: readonly LibraryRow[];
  readonly onRetrieve?: (id: string) => Promise<{ mediaType: string; bytes: string } | undefined>;
  readonly transcript?: TranscriptState;
  readonly onSend?: (payload: ReturnType<typeof buildPayload>) => void;
  readonly initial?: AppState;
  readonly bridge?: HostBridge;
}

export function App(props: AppProps) {
  useWindowChrome();
  const [state, dispatch] = useReducer(reduceApp, props.initial ?? initialState());
  const [live, dispatchLive] = useReducer(reduceLive, emptyLive());
  const currentRef = useRef(state.currentSessionId);
  currentRef.current = state.currentSessionId;
  const routeRef = useRef(state.route);
  routeRef.current = state.route;
  const liveDispatch = useCallback((action: LiveAction) => {
    dispatchLive(action);
    if (action.type === 'envelope' && action.envelope.type === 'frame') {
      /*
       * **只在"用户没在看别的东西"时才跟过去。**
       *
       * `select-session` 会强制 `route: 'transcript'`（`app-state.ts`），而流式
       * 输出期间 delta 每秒几十条。原来的条件是"当前会话的帧就跟"，于是用户点进
       * 资料库 / 连接器 / 工作流，下一帧就把他弹回对话页——那几个页面在模型说话
       * 期间事实上不可达。
       *
       * 从起始页跟过去仍然要保留：那正是"刚发完一句话，画面转到对话里"。
       * **但只跟当前这条**——只写"在起始页就跟"的话，用户点了新建回到起始页时，
       * 上一条还在流式输出的会话每来一帧都把他拽回去。那不是修好了劫持，
       * 是把它换了个方向（实测复现）。
       */
      const sessionId = action.envelope.sessionId;
      const following =
        currentRef.current === null ||
        (routeRef.current === 'launchpad' && currentRef.current === sessionId);
      if (following) {
        dispatch({ type: 'select-session', sessionId });
      }
    }
  }, []);
  const bridge = useHostRuntime(props.bridge, liveDispatch);
  const actions = useHostActions(bridge, live.openedWorkspaceId, dispatchLive);
  /*
   * 外观存不下去时**说出来**。走已有的 `SubmitError` 出口，不新造一处提示。
   *
   * 没有这句话时的形态（实测）：sidecar 崩了，主题图在界面上立刻生效、刷新之后
   * 全没了，而界面、控制台、日志三处一句错都没有。用户会以为是主题功能坏了，
   * 真正坏的是宿主进程。
   */
  const appearanceFailed = useCallback((error: unknown) => {
    dispatchLive({
      type: 'error',
      // 这个出口现在同时接读（灌回、主题清单）与写（save / remember）两侧的失败，
      // 措辞不能再只说"保存"——读不出来时那句话会把人往错的方向引。
      message: `外观同步失败：${error instanceof Error ? error.message : String(error)}`,
    });
  }, []);
  useAppearanceSync(
    bridge,
    {
      scheme: state.scheme,
      font: state.font,
      typeSize: state.typeSize,
      skin: state.skin,
    },
    dispatch,
    appearanceFailed,
  );
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.scheme = state.scheme;
    applyAppearance(
      root,
      { font: state.font, typeSize: state.typeSize, skin: state.skin },
      state.scheme,
    );
  }, [state.scheme, state.font, state.typeSize, state.skin]);
  const wallpaper = state.skin.origin === 'user' && Boolean(state.skin.hero);
  const surface =
    state.skin.origin === 'native' && state.skin.id === NATIVE_SKIN.id
      ? surfaceOf(state.scheme)
      : surfaceFromSkin(state.skin.colors, state.scheme);
  const sessions = titledSessions(
    live.connected ? live.sessions : state.sessions,
    live.transcripts,
  );
  /*
   * **窗口在后台时把要紧的事告诉用户。** 一次运行停在 `needs-input` 等批准，而用户
   * 切走了——他不知道，运行就停在那儿。什么时候该弹在 `notify-policy.ts`，
   * 怎么发在 `notify.ts`；这里只负责让它看得见会话状态。
   */
  useSessionNotifications(sessions);
  const current = sessions.find((session) => session.sessionId === state.currentSessionId);
  const transcript =
    state.currentSessionId !== null && live.transcripts[state.currentSessionId] !== undefined
      ? live.transcripts[state.currentSessionId]
      : (props.transcript ?? emptyTranscript());
  const workspaces = live.connected ? live.workspaces : (props.workspaces ?? []);
  const models = live.connected ? live.models : (props.models ?? []);
  const currentModelId = live.currentModelId ?? props.currentModelId ?? null;
  /*
   * **一打开就带着一个工作区**：上次选的那个，没有就第一个。
   *
   * 启动路径其实早就算出了该开哪一个（`loadWorkspaceScope` 的
   * `remembered ?? workspaces[0]`），但那个结论只灌进 live 状态的 `openedWorkspaceId`，
   * 而 reducer 那一份（`state.workspaceId`）要等用户手点才有值——**两份真相分了家**。
   *
   * 于是每个消费者各自回落，而漏掉回落的那个坏掉且不报错。实测原话是用户连着三次报
   * 「还是选不到团队」：团队选择器发的是裸的空串，宿主拒
   * `workspaceId 必须是非空字符串`，应用侧 `catch` 吞掉错误返回空表，屏幕上看起来
   * 就像"这个工作区里没有团队"。整条链上没有一处报错。
   *
   * **只在 reducer 还没有值时补**：用户点过之后以他点的为准，开场默认不许盖回去。
   */
  useEffect(() => {
    if (state.workspaceId !== '' || live.openedWorkspaceId === null) {
      return;
    }
    dispatch({ type: 'workspace', workspaceId: live.openedWorkspaceId });
  }, [state.workspaceId, live.openedWorkspaceId]);
  /*
   * 专家与专家团。**一份，五处用**（目录页 / `/` / `+` / 芯片 / 看板）——各处自己
   * 再取一次的后果是「芯片说带着甲、`/` 里标着当前是乙」，而两处都不会报错。
   *
   * 「这一段带着谁」在界面上**只有这一份**：团队是它的第二种取值（宿主那边互斥落在
   * 同一个字段上），因此下面那份团队清单只管"能选什么"，选中与当下带谁都走这里。
   */
  const summon = useSummon({
    bridge,
    workspaceId: state.workspaceId,
    sessionId: state.currentSessionId,
    onError: reportTo(dispatchLive),
  });
  const teamPicker = useTeamPicker({
    bridge,
    workspaceId: state.workspaceId,
    summon,
    onError: reportTo(dispatchLive),
  });
  /*
   * 技能页上那句「另有 N 个技能由已安装的专家提供」。**自带技能跟着主人走**那条裁决
   * 的必要配套：没有它，用户装了一批专家包而技能页上一份都不出现，且那是一片正常的
   * 空白（`use-dormant-skills.ts` 的头注释里有全文）。
   */
  const dormantSkills = useDormantSkills({ bridge, onError: reportTo(dispatchLive) });
  /*
   * 目录页那条「召唤」通栏：**开一个新任务**再把他召上去，顺带把开场白填进输入框。
   *
   * 与 `summon.onSummon`（`/`、`+`、芯片那三处）**不是同一件事**：那三处是"这一次
   * 运行带谁"，用户正打着字；目录页那一下是"从这一位开始一件新的事"。共用一条的
   * 后果写在 `app-flows.ts` 的 `summonInNewTask` 上——用户在 A 会话召唤 B，
   * A 的历史被另一个人格接管，且没有任何一处报错。
   *
   * **没有召唤能力就不给这个口子**（没连上宿主），于是那条通栏根本不摆。
   */
  const summonTask = summonTaskHandlerOf({
    bridge,
    workspaceId: state.workspaceId,
    workspaces: live.workspaces,
    dispatch,
    dispatchLive,
    onSummon: summon.onSummon,
  });
  const library = live.connected ? live.library : (props.library ?? []);
  /*
   * 这里曾经再回落一次 `live.workspaces[0]`。**删掉了**：上面那条效应一落，
   * `state.workspaceId` 就是唯一真相，而两处各写一份"该开哪一个"的规则必然漂移
   * ——漂移的那一刻，屏幕上这一格与发给宿主的那个标识会指向不同的工作区。
   */
  const workspaceId = state.workspaceId;
  /*
   * 统计、自检、inspect 三件事。**与 `actions` 分开**：那一份要求已经打开了一个
   * 工作区，而这三样跨全部工作区，一个都没打开时它们照样答得出话——而那正是最
   * 需要自检的时候（见 `use-observability.ts`）。
   */
  const diagnostics = useDiagnostics(bridge, workspaceId, live.runs);
  const assets = live.connected
    ? assetsOf(live.skills, live.experts, workspaceId)
    : (props.assets ?? []);
  const composerPlacement = composerPlacementOf(state.route);
  /*
   * 黑板跟着**这条会话召唤的那个团**走，不是工作区登记的第一个——两者不一样的时候，
   * 后者读回来的是别人团里的结论，而屏幕上看不出区别（见 `use-team-board.ts`）。
   *
   * **收的是召唤那一份，不是团队清单那一份。** 两者此前是两块互不通知的缓存，而只有
   * 后者会因一次 `/` 重取：用户从芯片或 `+` 召唤一个专家团，成员卡照常出现（那来自
   * agent 事件），而看板的「留言」区一直是空的，直到他碰巧敲一次 `/`。零报错。
   *
   * **`summoned.id` 就是黑板的键**：装配那一侧 `teamRuntimeOf` 直接拿它当团队名开板
   * （`run-wiring.ts` 的 `actor: { team: teamName }`），两处因此不可能指向两块板。
   * 召唤的是一位专家时给 `null`——那时确实没有团队，看板该清空。
   */
  const summonedTeam = summon.summoned?.kind === 'team' ? summon.summoned.id : null;
  useTeamBoardRefresh(
    bridge,
    state.currentSessionId,
    transcript ?? emptyTranscript(),
    summonedTeam,
    live.board,
    workspaceId,
    dispatchLive,
  );
  /*
   * **不知道的那几件事先问清楚。**
   *
   * 判据是数据本身（`missingSteps`）而不是一个"走过引导没有"的标记：标记会在数据被
   * 删掉之后继续说"走过了"，用户于是掉进一个发消息就报错、而错误与"你还没配模型"
   * 之间毫无联系的界面。三项各判各的，齐了就完全不出现。
   *
   * **只在连上宿主之后判**：没连上时 `workspaces` / `models` 恒为空，那会让一次
   * 掉线看起来像"你还没配过任何东西"。
   */
  const onboarding =
    live.connected && live.bootstrapped && bridge !== undefined
      ? missingSteps({
          displayName: live.userName,
          nameSkipped: live.nameSkipped,
          workspaces,
          models,
        })
      : [];
  return (
    <ConfigProvider
      theme={antdTheme(state.scheme, state.typeSize, wallpaper, surface)}
      button={{ autoInsertSpace: false }}
    >
      {onboarding.length === 0 ? null : (
        <Onboarding
          displayName={live.userName}
          nameSkipped={live.nameSkipped}
          workspaces={workspaces}
          models={models}
          onSaveName={(displayName) => {
            if (bridge !== undefined) {
              void rememberName(bridge, displayName, dispatchLive).catch(reportTo(dispatchLive));
            }
          }}
          onSkipName={() => {
            if (bridge !== undefined) {
              // 空串就是那句「不用称呼我」：宿主把它连同标记一起记下（`user-prompt.ts`）。
              void rememberName(bridge, '', dispatchLive).catch(reportTo(dispatchLive));
            }
          }}
          /*
           * **引导页上失败尤其不能吞。**
           *
           * 这一步是不能跳过的一堵墙（`skippableOf`）。重名、目录不可写、盘满都是真会
           * 发生的；吞掉之后用户看到的是"点了没反应"，而他没有第二条路可走。同一个
           * `createWorkspace` 在下面的 `onCreateWorkspace` 上一直带着 `.catch`，这里漏了。
           */
          onCreateWorkspace={(workspaceId, root) => {
            if (bridge !== undefined) {
              void createWorkspace(bridge, workspaceId, dispatchLive, root).catch(
                reportTo(dispatchLive),
              );
            }
          }}
          onSaveModel={(draft) => {
            if (bridge !== undefined) {
              void saveModel(bridge, draft, dispatchLive);
            }
          }}
        />
      )}
      <Shell
        state={{ ...state, sessions }}
        dispatch={dispatch}
        assets={assets}
        userName={live.userName}
        transcript={transcript ?? emptyTranscript()}
        liveConnected={live.connected}
        workspaces={workspaces}
        models={models}
        currentModelId={currentModelId}
        onSelectModel={(profileId) => {
          dispatchLive({ type: 'hydrate', currentModelId: profileId });
          if (bridge !== undefined) {
            void bridge.call('model.select', { profileId }).catch(reportTo(dispatchLive));
          }
        }}
        library={library}
        skills={live.skills}
        experts={live.experts}
        capabilities={live.capabilities}
        kernelPlugins={live.kernelPlugins}
        teams={live.teams}
        board={live.board}
        teamPicker={teamPicker}
        summon={summon}
        dormantSkills={dormantSkills}
        {...(summonTask === undefined ? {} : { onSummonTask: summonTask })}
        lastError={live.lastError}
        submitError={submitErrorOf({
          live,
          bridge,
          sessionId: state.currentSessionId,
          sandboxMode: state.sandboxMode,
          dispatchLive,
        })}
        current={current}
        composerPlacement={composerPlacement}
        onCreateWorkspace={(workspaceId, root) => {
          if (bridge === undefined) {
            // 「工作区」是这件东西唯一的名字（`rules/user-facing-copy.md` 裁决二）。
            dispatchLive({ type: 'error', message: offlineMessageOf('无法新建工作区') });
            return;
          }
          dispatch({ type: 'workspace', workspaceId });
          void createWorkspace(bridge, workspaceId, dispatchLive, root).catch(
            reportTo(dispatchLive),
          );
        }}
        onSelectWorkspace={(workspaceId) => {
          dispatch({ type: 'workspace', workspaceId });
          if (bridge !== undefined) {
            void loadWorkspaceScope(bridge, workspaceId, dispatchLive).catch(
              reportTo(dispatchLive),
            );
          }
        }}
        onNew={() => {
          void createLiveSession(
            bridge,
            state.workspaceId,
            live.workspaces,
            dispatch,
            dispatchLive,
          );
        }}
        onSend={async (payload) => {
          props.onSend?.(payload);
          await sendLive(bridge, state, live.workspaces, payload, dispatch, dispatchLive);
        }}
        onStop={() => {
          if (bridge === undefined || state.currentSessionId === null) {
            return;
          }
          void interruptTurn(bridge, state.currentSessionId);
        }}
        onAnswer={(payload) => {
          const sessionId = state.currentSessionId;
          const requestId = headRequest(current?.pendingRequests ?? [])?.id;
          if (bridge === undefined || sessionId === null || requestId === undefined) {
            return;
          }
          void bridge
            .call('session.answer', { sessionId, requestId, ...payload })
            .then((result) => {
              if (!answerOk(result)) {
                return;
              }
              dispatch({ type: 'answer', requestId });
              dispatchLive({
                type: 'answered',
                sessionId,
                requestId,
                ...answeredPartsOf(payload),
              });
            })
            .catch(reportTo(dispatchLive));
        }}
        onSaveModel={(draft) => {
          if (bridge === undefined) {
            return;
          }
          void saveModel(bridge, draft, dispatchLive);
        }}
        onSaveName={(displayName) => {
          if (bridge !== undefined) {
            void rememberName(bridge, displayName, dispatchLive).catch(reportTo(dispatchLive));
          }
        }}
        onRetrieve={(id) => retrieveArtifact(bridge, id, props.onRetrieve)}
        {...(actions === undefined ? {} : { actions })}
        {...(diagnostics === undefined ? {} : { diagnostics })}
      />
    </ConfigProvider>
  );
}

function Shell(props: ShellProps) {
  const { state, dispatch } = props;
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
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
      {...(props.assets === undefined ? {} : { assets: props.assets })}
      {...(props.actions === undefined ? {} : { actions: props.actions })}
      {...(props.submitError === undefined ? {} : { submitError: props.submitError })}
      {...(props.teamPicker === undefined ? {} : { teamPicker: props.teamPicker })}
      {...(props.summon === undefined ? {} : { summon: props.summon })}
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
          width={272}
          collapsedWidth={72}
          collapsed={state.sidebarCollapsed}
          trigger={null}
        >
          <AppSidebar
            state={state}
            dispatch={dispatch}
            workspaces={props.workspaces}
            onNew={props.onNew}
            onSelectWorkspace={props.onSelectWorkspace}
            onCreateWorkspace={props.onCreateWorkspace}
            {...sidebarHandlers(props.actions)}
          />
        </Layout.Sider>
        <Layout>
          <main
            className={styles.main}
            data-main={state.route}
            data-session-id={state.currentSessionId ?? ''}
          >
            <AppTopbar
              route={state.route}
              connected={props.liveConnected}
              {...topbarThreadOf(state.route, props.current)}
            />
            {props.composerPlacement === 'launchpad' ? (
              <div className={cx(styles.body, styles.bodyCentered)} data-scroll-pane="true">
                {error}
                <Launchpad userName={props.userName} />
                {composer}
              </div>
            ) : (
              <>
                <div className={styles.stage} data-scroll-stage="true">
                  <div className={styles.body} data-scroll-pane="true" ref={setPane}>
                    {error}
                    {state.route === 'transcript' ? (
                      <TranscriptPane
                        transcript={props.transcript}
                        session={props.current}
                        library={props.library}
                        board={props.board}
                        onOpenLibrary={() => {
                          dispatch({ type: 'route', route: 'library' });
                        }}
                        onRetrieve={props.onRetrieve}
                        {...(props.actions === undefined
                          ? {}
                          : { onExplain: props.actions.explainArtifact })}
                      />
                    ) : null}
                    {state.route === 'library' ? (
                      <LibraryPane
                        items={props.library}
                        onRetrieve={props.onRetrieve}
                        {...libraryHandlers(props.actions)}
                      />
                    ) : null}
                    {state.route === 'connectors' || state.route === 'workflows' ? (
                      <ConnectorsPane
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
                      <ActiveDock rows={props.transcript.rows} />
                    </>
                  ) : null}
                </div>
                {composer}
              </>
            )}
          </main>
        </Layout>
      </Layout>
      {state.overlay === 'settings' ? (
        <AppSettings {...settingsPanelPropsOf(state, dispatch, props)} />
      ) : null}
      <span data-main-routes={MAIN_ROUTES.join(',')} hidden />
    </div>
  );
}
