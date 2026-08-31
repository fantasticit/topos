import { ConfigProvider, message as antdMessage } from 'antd';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';

import { AppShell } from './AppShell.js';
import { useSessionQueue } from './use-session-queue.js';
import { titledSessions } from './session-title.js';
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
} from './app-flows.js';
import { Onboarding } from './Onboarding.js';
import { useSessionNotifications } from './use-notify.js';
import { missingSteps } from './onboarding-steps.js';
import { applyAppearance } from './appearance.js';
import { antdTheme } from './antd-theme.js';
import './antd-button.css';
import { surfaceForAppearance } from './surface-for-appearance.js';
import { useComposerShortcutHydration } from './use-composer-shortcut-hydration.js';
import { useUiModuleConnections } from './use-ui-module-connections.js';
import { useWindowChrome } from './use-window-chrome.js';
import { NativeWindowControls } from './WindowControls.js';
import { reduceApp, initialState, type AppState } from './app-state.js';
import {
  createWorkspace,
  loadWorkspaceScope,
  interruptTurn,
  rememberComposerSendShortcut,
  rememberName,
} from './host-commands.js';
import type { HostBridge } from './host-bridge.js';
import {
  emptyLive,
  reduceLive,
  type ListedModel,
  type ListedWorkspace,
  type LiveAction,
} from './live-state.js';
import { answeredPartsOf, headRequest } from './pending-request.js';
import { buildPayload } from './slash.js';
import { emptyTranscript, type TranscriptState } from './transcript-model.js';
import { useHostRuntime } from './use-host.js';
import { useDiagnostics } from './use-observability.js';
import type { ComposerSendShortcut } from './composer-shortcut.js';
import { usePointerModality } from './use-pointer-modality.js';
import { useHistoryRuns } from './use-history-durations.js';
import { createUiServices } from './ui-services.js';
import { useUiSessions } from './use-ui-sessions.js';
import { createUiAppearance } from './ui-appearance.js';

function composerShortcutSaverOf(
  bridge: HostBridge | undefined,
  dispatch: (action: LiveAction) => void,
): ((shortcut: ComposerSendShortcut) => void) | undefined {
  if (bridge === undefined) {
    return undefined;
  }
  return (shortcut) => {
    void rememberComposerSendShortcut(bridge, shortcut).catch(reportTo(dispatch));
  };
}

export interface AppProps {
  readonly workspaces?: readonly ListedWorkspace[];
  readonly models?: readonly ListedModel[];
  readonly currentModelId?: string | null;
  readonly transcript?: TranscriptState;
  readonly onSend?: (payload: ReturnType<typeof buildPayload>) => void;
  readonly initial?: AppState;
  readonly bridge?: HostBridge;
}

function transcriptOf(
  transcripts: Readonly<Record<string, TranscriptState>>,
  sessionId: string | null,
  provided: TranscriptState | undefined,
): TranscriptState {
  return (sessionId === null ? undefined : transcripts[sessionId]) ?? provided ?? emptyTranscript();
}

export function App(props: AppProps) {
  useWindowChrome();
  usePointerModality();
  const [feedback, feedbackHolder] = antdMessage.useMessage();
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
  const uiSessions = useUiSessions(bridge, state, live, dispatch, dispatchLive);
  const [appearanceService] = useState(() => createUiAppearance(state, dispatch));
  useEffect(() => {
    appearanceService.update(state);
  }, [appearanceService, state]);
  const uiServices = useMemo(() => {
    const base = createUiServices(bridge, dispatch, (_owner, error) =>
      dispatchLive({
        type: 'error',
        message: `插件事件处理失败：${error instanceof Error ? error.message : String(error)}`,
      }),
    );
    return (owner: string) => ({
      ...base(owner),
      sessions: uiSessions,
      appearance: appearanceService,
      feedback: {
        error: (message: string) => dispatchLive({ type: 'error', message }),
        warning: (message: string) => {
          void feedback.warning(message);
        },
      },
    });
  }, [bridge, appearanceService, uiSessions, feedback]);
  useUiModuleConnections(uiServices, live.capabilities);
  const composerShortcutSaver = composerShortcutSaverOf(bridge, dispatchLive);
  const actions = useHostActions(bridge, live.openedWorkspaceId, dispatchLive);
  useComposerShortcutHydration(bridge, dispatch);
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
  const surface = surfaceForAppearance(state.skin, state.scheme);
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
  const historicalRuns = useHistoryRuns(bridge, state.currentSessionId, state.workspaceId);
  const transcript = transcriptOf(live.transcripts, state.currentSessionId, props.transcript);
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
  // 当前会话排着的那些话。没连上后台服务、或还没有当前会话时是 `undefined`（那一档不摆）。
  const queue = useSessionQueue(
    bridge,
    state.currentSessionId,
    live.queues,
    // 宿主拒绝（那一项刚被放行 / 带着预先批准）与异常都从这里说出去，不静默。
    reportTo(dispatchLive),
    // “编辑”借用唯一的主输入框，原项仍在队列中，继续复用附件、技能、专家与斜杠能力。
    (text) => {
      dispatch({ type: 'compose-prompt', text, keepRoute: true });
    },
  );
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
  // 长期记忆与诊断一样由设置页按需读取；用户级在没选工作区时仍然可见。
  const composerPlacement = composerPlacementOf(state.route);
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
      {feedbackHolder}
      {/*
       * **头像的加载器包在这里，只此一处。** 它是这棵树里唯一走 context 的东西，
       * 理由整段写在 `AgentAvatar.tsx` 上：头像出现的地方全是叶子（目录卡、转录行、
       * 活动面板的行、输入框下那枚芯片），而喂着它们的四五层容器与"取一张图"毫无关系。
       * 不接（用例、还没连上宿主的那一刻）即一律画兜底图标，与"这个包没有头像"同一条降级。
       */}
      <NativeWindowControls />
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
      <AppShell
        state={{ ...state, sessions }}
        dispatch={dispatch}
        userName={live.userName}
        transcript={transcript ?? emptyTranscript()}
        historicalDurations={historicalRuns.map((run) => run.durationMs)}
        historicalFinishedAts={historicalRuns.map((run) => run.finishedAt)}
        historicalRunIds={historicalRuns.map((run) => run.runId)}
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
        capabilities={live.capabilities}
        kernelPlugins={live.kernelPlugins}
        pluginCommands={live.pluginCommands}
        uiServices={uiServices}
        queue={queue}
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
        onSaveComposerSendShortcut={composerShortcutSaver}
        {...(actions === undefined ? {} : { actions })}
        {...(diagnostics === undefined ? {} : { diagnostics })}
      />
    </ConfigProvider>
  );
}
