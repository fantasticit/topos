import { ConfigProvider, Layout } from 'antd';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';

import { AppComposer } from './AppComposer.js';
import { AppTopbar } from './AppTopbar.js';
import { AppSettings } from './AppSettings.js';
import { AppSidebar } from './AppSidebar.js';
import { ConnectorsPane, Launchpad } from './AppPanes.js';
import { TranscriptPane } from './AppTranscript.js';
import { ScrollToLatest } from './ScrollToLatest.js';
import { LibraryPane, type LibraryScope } from './AppLibrary.js';
import { applyAppearance } from './appearance.js';
import { antdTheme } from './antd-theme.js';
import { useAppearanceSync } from './use-appearance-sync.js';
import { surfaceFromSkin } from './skin.js';
import { surfaceOf } from './theme.js';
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
  leftBehindByArchive,
  loadAllArtifacts,
  loadWorkspaceScope,
  retrievePayloadOf,
  interruptTurn,
} from './host-commands.js';
import { createHostActions, type HostActions } from './host-actions.js';
import { createLiveSession, saveModel, sendLive } from './app-flows.js';
import type { HostBridge } from './host-bridge.js';
import {
  emptyLive,
  reduceLive,
  type LibraryRow,
  type ListedAsset,
  type ListedModel,
  type ListedWorkspace,
  type LiveAction,
  type PluginRow,
} from './live-state.js';
import { MAIN_ROUTES } from './nav.js';
import { headRequest, requestOutcomeStatusOf, type RequestAnswer } from './pending-request.js';
import { buildPayload } from './slash.js';
import { applyFrame, emptyTranscript, type TranscriptState } from './transcript-model.js';
import { useHostRuntime } from './use-host.js';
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
  // 资料库看哪一片。缺省当前空间：在里面干活时，别的空间的产物是干扰。
  const [libraryScope, setLibraryScope] = useState<LibraryScope>('workspace');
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
  const appearance = useMemo(
    () => ({
      scheme: state.scheme,
      font: state.font,
      typeSize: state.typeSize,
      skin: state.skin,
    }),
    [state.font, state.scheme, state.skin, state.typeSize],
  );
  useAppearanceSync(bridge, appearance, dispatch, props.bridge === undefined);
  useEffect(() => {
    document.documentElement.dataset.scheme = state.scheme;
    applyAppearance(
      document.documentElement,
      { font: state.font, typeSize: state.typeSize, skin: state.skin },
      state.scheme,
    );
  }, [state.scheme, state.font, state.typeSize, state.skin]);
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
  const assets = live.connected
    ? assetsOf(
        live.skills,
        live.experts,
        state.workspaceId === '' ? (live.workspaces[0]?.id ?? '') : state.workspaceId,
      )
    : (props.assets ?? []);
  const composerPlacement = composerPlacementOf(state.route);
  /*
   * 宿主能力**绑好当前工作区**再往下传。
   *
   * 用 `openedWorkspaceId`（host 真正打开的那个）而不是界面上的选中项：选中是意图，
   * 打开是事实。装载还在路上时按意图去问，会问到一个 host 还没切过去的空间。
   */
  const actions = useMemo(
    () =>
      bridge === undefined
        ? undefined
        : createHostActions(bridge, live.openedWorkspaceId ?? state.workspaceId, dispatchLive),
    [bridge, live.openedWorkspaceId, state.workspaceId],
  );
  return (
    <ConfigProvider
      theme={antdTheme(
        state.scheme,
        state.typeSize,
        state.skin.hero !== null,
        state.skin.origin === 'native' && state.skin.id === 'native'
          ? surfaceOf(state.scheme)
          : surfaceFromSkin(state.skin.colors, state.scheme),
      )}
    >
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
          /*
           * **只改这一端的选择，不动全局默认。**
           *
           * 从前这里调 `model.select`——那是改 `config.json` 里的 `currentId`，
           * 于是用户开着的另一个会话会在下一轮悄悄换掉模型，而那边界面上显示的
           * 还是原来那个。现在选中的档案跟着 `session.submit` 走（见 `submitTurn`）。
           */
          dispatchLive({ type: 'hydrate', currentModelId: profileId });
        }}
        library={library}
        skills={live.skills}
        experts={live.experts}
        workflows={live.workflows}
        plugins={live.plugins}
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
        actions={actions}
        onArchiveSession={(sessionId) => {
          void actions?.archiveSession(sessionId).then((sessions) => {
            /*
             * **归档 ≠ 从列表消失**：盘上有日志的会话仍会被列出来。真的没了、且没的
             * 正是当前看着的那条时才离开转录页——否则用户会盯着一份已经不存在的转录。
             */
            if (
              sessions !== undefined &&
              leftBehindByArchive(sessions, sessionId, state.currentSessionId)
            ) {
              dispatch({ type: 'route', route: 'launchpad' });
            }
          });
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
        libraryScope={libraryScope}
        onLibraryScope={(next) => {
          setLibraryScope(next);
          if (bridge === undefined || next !== 'all') {
            return;
          }
          /*
           * 换到"所有空间"时才去取跨空间那一档。
           *
           * 取回来的行覆盖当前这份 `library`：两档展示的是同一种东西，界面上只有
           * 一个列表；各存一份会让"切回来"时看到一份过期的旧数据。
           */
          void loadAllArtifacts(bridge).then((rows) => {
            dispatchLive({ type: 'hydrate', library: rows });
          });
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
  libraryScope: LibraryScope;
  onLibraryScope: (scope: LibraryScope) => void;
  skills: readonly ListedAsset[];
  experts: readonly ListedAsset[];
  /** 工作流只有名字：那一路走扫目录，为的是让解析不了的坏模板也露面。 */
  workflows: readonly string[];
  plugins: readonly PluginRow[];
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
  /**
   * 已绑好当前工作区的那批宿主能力。**没有宿主时是 undefined**，下面的组件据此
   * 不画对应入口——没有能力就别画按钮。
   */
  actions?: HostActions | undefined;
  onArchiveSession: (sessionId: string) => void;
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
            {...(props.actions === undefined ? {} : { onArchiveSession: props.onArchiveSession })}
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
                      <LibraryPane
                        items={props.library}
                        onRetrieve={props.onRetrieve}
                        scope={props.libraryScope}
                        onScopeChange={props.onLibraryScope}
                        onExplain={props.actions?.explainArtifact}
                      />
                    ) : null}
                    {state.route === 'connectors' || state.route === 'workflows' ? (
                      <ConnectorsPane
                        skills={props.skills}
                        experts={props.experts}
                        workflows={props.workflows}
                        plugins={props.plugins}
                        onReadAsset={props.actions?.readAsset}
                        onWriteAsset={props.actions?.writeAsset}
                        onAuditPlugin={props.actions?.auditPlugin}
                        onSetPluginEnabled={props.actions?.setPluginEnabled}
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
          lastError={props.lastError}
          onSaveModel={props.onSaveModel}
        />
      ) : null}
      <span data-main-routes={MAIN_ROUTES.join(',')} hidden />
    </div>
  );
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
