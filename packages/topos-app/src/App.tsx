import { ConfigProvider, Layout } from 'antd';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';

import { AppComposer } from './AppComposer.js';
import { sessionFilesOf } from './session-files.js';
import { titledSessions } from './session-title.js';
import { AppTopbar } from './AppTopbar.js';
import { SubmitError, type SubmitErrorProps } from './SubmitError.js';
import { AppSettings } from './AppSettings.js';
import type { HostActions } from './host-actions.js';
import { useHostActions } from './use-host-actions.js';
import {
  answerOk,
  reportTo,
  composerPlacementOf,
  createLiveSession,
  saveModel,
  sendLive,
  submitErrorOf,
  connectorHandlers,
  libraryHandlers,
  retrieveArtifact,
  sidebarHandlers,
  topbarThreadOf,
} from './app-flows.js';
import { AppSidebar } from './AppSidebar.js';
import { Onboarding } from './Onboarding.js';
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
import {
  reduceApp,
  initialState,
  type AppState,
  type AppAction,
  type LaunchpadAsset,
} from './app-state.js';
import {
  assetsOf,
  createWorkspace,
  loadWorkspaceScope,
  interruptTurn,
  rememberName,
} from './host-commands.js';
import type { HostBridge } from './host-bridge.js';
import {
  type ListedAsset,
  emptyLive,
  reduceLive,
  type LibraryRow,
  type ListedModel,
  type ListedWorkspace,
  type LiveAction,
  type PluginRow,
} from './live-state.js';
import type { TeamBoardData } from './TeamBoard.js';
import { MAIN_ROUTES } from './nav.js';
import { answeredPartsOf, headRequest, type RequestAnswer } from './pending-request.js';
import { buildPayload } from './slash.js';
import { applyFrame, emptyTranscript, type TranscriptState } from './transcript-model.js';
import { useHostRuntime } from './use-host.js';
import { expertsOf } from './team-experts.js';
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
      message: `外观没有保存到宿主：${error instanceof Error ? error.message : String(error)}`,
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
  const current = sessions.find((session) => session.sessionId === state.currentSessionId);
  const transcript =
    state.currentSessionId !== null && live.transcripts[state.currentSessionId] !== undefined
      ? live.transcripts[state.currentSessionId]
      : (props.transcript ?? emptyTranscript());
  const workspaces = live.connected ? live.workspaces : (props.workspaces ?? []);
  const models = live.connected ? live.models : (props.models ?? []);
  const currentModelId = live.currentModelId ?? props.currentModelId ?? null;
  const library = live.connected ? live.library : (props.library ?? []);
  const workspaceId = state.workspaceId === '' ? (live.workspaces[0]?.id ?? '') : state.workspaceId;
  const assets = live.connected
    ? assetsOf(live.skills, live.experts, workspaceId)
    : (props.assets ?? []);
  const composerPlacement = composerPlacementOf(state.route);
  useTeamBoardRefresh(
    bridge,
    state.currentSessionId,
    transcript ?? emptyTranscript(),
    live.teams,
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
          /*
           * **引导页上失败尤其不能吞。**
           *
           * 建工作区那一步是不能跳过的一堵墙（`skippableOf`）。重名、目录不可写、盘满
           * ——这些都是真会发生的；吞掉之后用户看到的是"点了没反应"，而他没有第二条路
           * 可走。同一个 `createWorkspace` 在下面的 `onCreateWorkspace` 上一直是带
           * `.catch` 的，这里漏了。
           */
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
          onCreateWorkspace={(workspaceId) => {
            if (bridge !== undefined) {
              void createWorkspace(bridge, workspaceId, dispatchLive).catch(reportTo(dispatchLive));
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
        plugins={live.plugins}
        teams={live.teams}
        board={live.board}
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
        onCreateWorkspace={(workspaceId) => {
          if (bridge === undefined) {
            dispatchLive({ type: 'error', message: '未连接宿主。' });
            return;
          }
          dispatch({ type: 'workspace', workspaceId });
          void createWorkspace(bridge, workspaceId, dispatchLive).catch(reportTo(dispatchLive));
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
        visionId={live.visionId}
        {...(actions === undefined ? {} : { actions })}
      />
    </ConfigProvider>
  );
}

function Shell(props: {
  state: AppState;
  dispatch: (action: AppAction) => void;
  assets: readonly LaunchpadAsset[];
  /** 用户希望被怎么称呼。起始页拿它打招呼；空串即还没填过。 */
  userName: string;
  transcript: TranscriptState;
  liveConnected: boolean;
  workspaces: readonly ListedWorkspace[];
  models: readonly ListedModel[];
  currentModelId: string | null;
  library: readonly LibraryRow[];
  skills: readonly ListedAsset[];
  experts: readonly ListedAsset[];
  plugins: readonly PluginRow[];
  teams: readonly string[];
  board: TeamBoardData;
  /** 界面能对宿主做的那些事，已绑好当前工作区。**不给即那些入口都不出现**。 */
  actions?: HostActions | undefined;
  lastError: string;
  /** 输入框旁边那条失败提示的全部入参（含码与「强制接管」）。见 `submitErrorOf`。 */
  submitError?: SubmitErrorProps | undefined;
  current: AppState['sessions'][number] | undefined;
  composerPlacement: 'launchpad' | 'transcript' | 'hidden';
  /**
   * 选中一个工作区。**此前这个口子是空的**——`AppSidebar` 声明了它，而这里
   * 从没传过，于是点一个空间只改了本地 state，host 完全不知道，会话与资料库
   * 还是上一个工作区的。
   */
  onSelectWorkspace: (workspaceId: string) => void;
  /** 新建一个空间并立刻打开它。 */
  onCreateWorkspace: (workspaceId: string) => void;
  onNew: () => void;
  onSend: (payload: ReturnType<typeof buildPayload>) => void;
  onStop: () => void;
  onAnswer: (payload: RequestAnswer) => void;
  onSaveModel: (draft: Record<string, unknown>) => void;
  /** 改称呼。引导页问过一次，但那是**唯一**一次——没有这个口子就再也改不了。 */
  onSaveName: (displayName: string) => void;
  /** 当前指定给看图用的模型档案。 */
  visionId?: string | null;
  onSelectModel: (profileId: string) => void;
  onRetrieve: (id: string) => Promise<{ mediaType: string; bytes: string } | undefined>;
}) {
  const { state, dispatch } = props;
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  const composer =
    props.composerPlacement === 'hidden' ? null : (
      <div
        className={cx(
          styles.dock,
          props.composerPlacement === 'launchpad' ? styles.dockCenter : styles.dockBottom,
        )}
        data-composer-dock={props.composerPlacement === 'launchpad' ? 'center' : 'bottom'}
      >
        <SubmitError {...(props.submitError ?? { message: props.lastError })} />
        <AppComposer
          workspaceId={state.workspaceId}
          sandboxMode={state.sandboxMode}
          placement={props.composerPlacement}
          assets={props.assets}
          files={sessionFilesOf(props.library, state.currentSessionId)}
          workspaces={props.workspaces}
          dispatch={dispatch}
          onSend={props.onSend}
          busy={props.current?.phase === 'running' || props.current?.phase === 'queued'}
          onStop={props.onStop}
          onSelectWorkspace={props.onSelectWorkspace}
          onCreateWorkspace={props.onCreateWorkspace}
          models={props.models}
          currentModelId={props.currentModelId}
          onSelectModel={props.onSelectModel}
          {...(props.actions === undefined ? {} : { onUpload: props.actions.uploadFile })}
          {...(() => {
            // `exactOptionalPropertyTypes` 下可选属性不收显式 `undefined`：
            // 没有待答请求时**不传这个键**，而不是传一个 undefined。
            const pending = headRequest(props.current?.pendingRequests ?? []);
            return pending === undefined ? {} : { pending };
          })()}
          onAnswer={props.onAnswer}
        />
      </div>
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
                        plugins={props.plugins}
                        teams={props.teams}
                        board={props.board}
                        dispatched={expertsOf(props.transcript.rows)}
                        {...connectorHandlers(props.actions)}
                        {...(state.route === 'workflows' ? { defaultTab: 'workflows' } : {})}
                      />
                    ) : null}
                  </div>
                  {state.route === 'transcript' ? (
                    <ScrollToLatest pane={pane} stickKey={props.transcript.lastSeq} />
                  ) : null}
                </div>
                {composer}
              </>
            )}
          </main>
        </Layout>
      </Layout>
      {state.overlay === 'settings' ? (
        <AppSettings
          scheme={state.scheme}
          font={state.font}
          typeSize={state.typeSize}
          skin={state.skin}
          skins={state.skins}
          dispatch={dispatch}
          models={props.models}
          currentModelId={props.currentModelId}
          lastError={props.lastError}
          onSaveModel={props.onSaveModel}
          displayName={props.userName}
          onSaveName={props.onSaveName}
          {...(props.actions === undefined ? {} : { onPickVision: props.actions.pickVisionModel })}
          {...(props.visionId === undefined ? {} : { visionId: props.visionId })}
        />
      ) : null}
      <span data-main-routes={MAIN_ROUTES.join(',')} hidden />
    </div>
  );
}

export { applyFrame, emptyTranscript };
