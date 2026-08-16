import { ConfigProvider, Layout } from 'antd';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';

import { AppComposer } from './AppComposer.js';
import { AppTopbar } from './AppTopbar.js';
import { AppSettings } from './AppSettings.js';
import { AppSidebar } from './AppSidebar.js';
import { ConnectorsPane, Launchpad } from './AppPanes.js';
import { TranscriptPane } from './AppTranscript.js';
import { ScrollToLatest } from './ScrollToLatest.js';
import { LibraryPane } from './AppLibrary.js';
import { antdTheme } from './antd-theme.js';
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
  ensureWorkspace,
  loadWorkspaceScope,
  modelListOf,
  retrievePayloadOf,
  startSession,
  submitTurn,
  interruptTurn,
} from './host-commands.js';
import type { HostBridge } from './host-bridge.js';
import {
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
import { headRequest, requestOutcomeStatusOf, type RequestAnswer } from './pending-request.js';
import { buildPayload } from './slash.js';
import { applyFrame, emptyTranscript, type TranscriptState } from './transcript-model.js';
import { useHostRuntime } from './use-host.js';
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
  const liveDispatch = useCallback((action: LiveAction) => {
    dispatchLive(action);
    if (action.type === 'envelope' && action.envelope.type === 'frame') {
      const focused = currentRef.current;
      if (focused === null || focused === action.envelope.sessionId) {
        dispatch({ type: 'select-session', sessionId: action.envelope.sessionId });
      }
    }
  }, []);
  const bridge = useHostRuntime(props.bridge, liveDispatch);
  useEffect(() => {
    document.documentElement.dataset.scheme = state.scheme;
  }, [state.scheme]);
  const sessions = live.connected ? live.sessions : state.sessions;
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
  return (
    <ConfigProvider theme={antdTheme(state.scheme)}>
      <Shell
        state={{ ...state, sessions }}
        dispatch={dispatch}
        assets={assets}
        transcript={transcript ?? emptyTranscript()}
        liveConnected={live.connected}
        workspaces={workspaces}
        models={models}
        currentModelId={currentModelId}
        onSelectModel={(profileId) => {
          dispatchLive({ type: 'hydrate', currentModelId: profileId });
          if (bridge !== undefined) {
            void bridge.call('model.select', { profileId }).catch((error: unknown) => {
              dispatchLive({
                type: 'error',
                message: error instanceof Error ? error.message : String(error),
              });
            });
          }
        }}
        library={library}
        skills={live.skills}
        experts={live.experts}
        plugins={live.plugins}
        teams={live.teams}
        board={live.board}
        lastError={live.lastError}
        current={current}
        composerPlacement={composerPlacement}
        onCreateWorkspace={(workspaceId) => {
          if (bridge === undefined) {
            dispatchLive({ type: 'error', message: '未连接宿主。' });
            return;
          }
          dispatch({ type: 'workspace', workspaceId });
          void createWorkspace(bridge, workspaceId, dispatchLive).catch((error: unknown) => {
            dispatchLive({
              type: 'error',
              message: error instanceof Error ? error.message : String(error),
            });
          });
        }}
        onSelectWorkspace={(workspaceId) => {
          dispatch({ type: 'workspace', workspaceId });
          if (bridge !== undefined) {
            void loadWorkspaceScope(bridge, workspaceId, dispatchLive).catch((error: unknown) => {
              dispatchLive({
                type: 'error',
                message: error instanceof Error ? error.message : String(error),
              });
            });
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
                status: requestOutcomeStatusOf(payload),
              });
            })
            .catch((error: unknown) => {
              dispatchLive({
                type: 'error',
                message: error instanceof Error ? error.message : String(error),
              });
            });
        }}
        onSaveModel={(draft) => {
          if (bridge === undefined) {
            return;
          }
          void saveModel(bridge, draft, dispatchLive);
        }}
        onRetrieve={async (id) => {
          if (props.onRetrieve !== undefined) {
            return props.onRetrieve(id);
          }
          if (bridge === undefined) {
            return undefined;
          }
          return retrievePayloadOf(await bridge.call('library.retrieve', { id }));
        }}
      />
    </ConfigProvider>
  );
}

function Shell(props: {
  state: AppState;
  dispatch: (action: AppAction) => void;
  assets: readonly LaunchpadAsset[];
  transcript: TranscriptState;
  liveConnected: boolean;
  workspaces: readonly ListedWorkspace[];
  models: readonly ListedModel[];
  currentModelId: string | null;
  library: readonly LibraryRow[];
  skills: readonly string[];
  experts: readonly string[];
  plugins: readonly PluginRow[];
  teams: readonly string[];
  board: TeamBoardData;
  lastError: string;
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
        <AppComposer
          workspaceId={state.workspaceId}
          sandboxMode={state.sandboxMode}
          placement={props.composerPlacement}
          assets={props.assets}
          files={props.library.map((item) => ({ id: item.id, name: item.name }))}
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
          pending={headRequest(props.current?.pendingRequests ?? [])}
          onAnswer={props.onAnswer}
          onCommand={(name) => {
            if (name === 'new') {
              props.onNew();
            }
            if (name === 'model') {
              dispatch({ type: 'open-settings' });
            }
          }}
        />
      </div>
    );
  const error = props.lastError === '' ? null : <p data-host-error="true">{props.lastError}</p>;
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
              models={props.models}
              currentModelId={props.currentModelId}
            />
            {props.composerPlacement === 'launchpad' ? (
              <div className={cx(styles.body, styles.bodyCentered)} data-scroll-pane="true">
                {error}
                <Launchpad />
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
                      />
                    ) : null}
                    {state.route === 'library' ? (
                      <LibraryPane items={props.library} onRetrieve={props.onRetrieve} />
                    ) : null}
                    {state.route === 'connectors' || state.route === 'workflows' ? (
                      <ConnectorsPane
                        skills={props.skills}
                        experts={props.experts}
                        plugins={props.plugins}
                        teams={props.teams}
                        board={props.board}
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
          dispatch={dispatch}
          models={props.models}
          lastError={props.lastError}
          onSaveModel={props.onSaveModel}
        />
      ) : null}
      <span data-main-routes={MAIN_ROUTES.join(',')} hidden />
    </div>
  );
}

async function createLiveSession(
  bridge: HostBridge | undefined,
  workspaceId: string,
  workspaces: readonly { id: string; name: string }[],
  dispatch: (action: AppAction) => void,
  dispatchLive: (action: LiveAction) => void,
): Promise<void> {
  dispatch({ type: 'route', route: 'launchpad' });
  if (bridge === undefined) {
    return;
  }
  try {
    const workspace = await ensureWorkspace(bridge, workspaceId, workspaces);
    const session = await startSession(bridge, workspace.id);
    dispatchLive({ type: 'put-session', session });
    dispatchLive({
      type: 'hydrate',
      workspaces: workspaces.some((item) => item.id === workspace.id)
        ? workspaces
        : [...workspaces, workspace],
    });
    dispatch({ type: 'begin', sessionId: session.sessionId, workspaceId: workspace.id });
  } catch (error) {
    dispatchLive({
      type: 'error',
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

async function sendLive(
  bridge: HostBridge | undefined,
  state: AppState,
  workspaces: readonly { id: string; name: string }[],
  payload: ReturnType<typeof buildPayload>,
  dispatch: (action: AppAction) => void,
  dispatchLive: (action: LiveAction) => void,
): Promise<void> {
  if (bridge === undefined) {
    dispatchLive({ type: 'error', message: '未连接宿主。' });
    return;
  }
  try {
    const workspace = await ensureWorkspace(
      bridge,
      payload.workspaceId || state.workspaceId,
      workspaces,
    );
    dispatch({ type: 'workspace', workspaceId: workspace.id });
    let sessionId = state.currentSessionId;
    if (sessionId === null) {
      const session = await startSession(bridge, workspace.id);
      dispatchLive({ type: 'put-session', session });
      dispatch({ type: 'begin', sessionId: session.sessionId, workspaceId: workspace.id });
      sessionId = session.sessionId;
    }
    dispatchLive({ type: 'local-user', sessionId, text: payload.text });
    dispatch({ type: 'route', route: 'transcript' });
    await submitTurn(bridge, sessionId, payload.text, payload.sandboxMode);
  } catch (error) {
    dispatchLive({
      type: 'error',
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

async function saveModel(
  bridge: HostBridge,
  draft: Record<string, unknown>,
  dispatchLive: (action: LiveAction) => void,
): Promise<void> {
  try {
    await bridge.call('model.upsert', draft);
    await bridge.call('model.select', { profileId: String(draft.id) });
    const listed = modelListOf(await bridge.call('model.list'));
    dispatchLive({ type: 'hydrate', models: listed.models, currentModelId: listed.currentModelId });
  } catch (error) {
    dispatchLive({
      type: 'error',
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

export { applyFrame, emptyTranscript };

function composerPlacementOf(route: AppState['route']): 'launchpad' | 'transcript' | 'hidden' {
  if (route === 'launchpad') {
    return 'launchpad';
  }
  if (route === 'transcript') {
    return 'transcript';
  }
  return 'hidden';
}

function answerOk(result: unknown): boolean {
  if (typeof result !== 'object' || result === null) {
    return false;
  }
  return (result as { ok?: unknown }).ok === true;
}
