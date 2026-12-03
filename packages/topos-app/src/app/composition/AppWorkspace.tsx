import { AutomaticUpdateScheduler } from '@/features/diagnostics/index.js';
import { ShellNavigationTools } from '@/app/shell/ShellNavigationTools.js';
import { WorkspacePreferences } from './WorkspacePreferences.js';
import { useGuardedAppDispatch, useGuardedWorkspaceCommands } from './use-guarded-navigation.js';
import { WorkspaceHeader, identityProps } from './WorkspaceHeader.js';
import { usePluginConfigCrumb } from './use-plugin-config-crumb.js';
import { useRouteFallback } from './use-route-fallback.js';
import { AppComposerDock } from './AppComposerDock.js';
import { useWorkspaceSelection } from './use-workspace-selection.js';
import { panelLayerPropsOf } from './PluginPanelLayer.js';
import { useWorkspaceHolderGate, withQueueRestoring } from './use-holder-gate.js';
import { reportPluginErrorTo } from './plugin-error-text.js';
import { PluginInputRequestSurfaces } from '@/app/composition/PluginInputRequestSurfaces.js';
import { composerBandsOf, pluginComposerAddonsOf } from '@/app/composition/PluginComposerAddons.js';
import { pluginComposerToolbarOf } from '@/app/composition/PluginComposerToolbar.js';
import { composerShortcutSaverOf } from '@/app/composition/composer-shortcut-saver.js';
import { transcriptOf } from '@/app/composition/conversation-selection.js';

import { type AppProps } from '@/app/app-props.js';
import { AppProviders } from '@/app/composition/AppProviders.js';
import { LazyAppSettings } from '@/app/composition/lazy-overlays.js';
import { ConversationWorkspace } from '@/app/composition/ConversationWorkspace.js';
import { WorkspaceRoutes } from '@/app/composition/WorkspaceRoutes.js';
import { PluginFeedbackLayer } from '@/app/composition/PluginFeedback.js';
import {
  composerPlacementOf,
  conversationTaskHandlerOf,
  shouldFollowSession,
  submitErrorOf,
  sidebarHandlers,
  workspaceRevealProps,
} from '@/app/composition/app-flows.js';
import { collaborationTaskHandlerOf } from '@/app/composition/collaboration-task-flow.js';
import { settingsPanelPropsOf } from '@/app/composition/settings-panel.js';
import { WorkspaceOverlays } from '@/app/composition/WorkspaceOverlays.js';
import { liveFallbacks } from '@/app/composition/live-fallbacks.js';
import { useWorkspaceNavigation } from '@/app/composition/use-workspace-navigation.js';
import { useWorkspaceFileColumn } from '@/app/composition/use-workspace-file-column.js';
import { useAppearanceSurfacePort } from '@/app/composition/use-appearance-surface-port.js';
import { TaskWorkspaceServices } from './TaskWorkspaceServices.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { SubmitError } from '@/features/conversation/index.js';
import { modelPurposeOptionsOf } from '@/features/models/model/index.js';
import { useCallback, useMemo, useReducer } from 'react';
import { useHostRuntime } from '@/app/bootstrap/use-host.js';
import { initialStateFrom, reduceApp } from '@/app/composition/app-state.js';
import {
  desktopPreferencePortsOf,
  useDesktopPreferenceSynchronization,
} from '@/app/composition/desktop-preferences.js';
import { emptyLive, reduceLive, type LiveAction } from '@/app/composition/live-state.js';
import { useConversationOverlays } from '@/app/composition/use-conversation-overlays.js';
import {
  useAppearanceFailure,
  useAppServices,
  useComposeHandlers,
  useHistoricalColumns,
  useLaunchpadAssets,
  useWorkspaceRefs,
  useLocalPagePreview,
  useRootVisuals,
  useDerivedLogPort,
  useWorkspaceDiagnostics,
} from '@/app/composition/use-root-derivations.js';
import { useHistoryRuns } from '@/app/composition/use-history-durations.js';
import { useHostActions, usePluginCommandsRetry } from '@/app/composition/use-host-actions.js';
import { useCatalogInvalidation } from '@/app/composition/use-catalog-invalidation.js';
import { useSessionNotifications } from '@/app/composition/use-notify.js';
import { useConversationFileState } from '@/app/composition/use-conversation-files.js';
import { AppShell } from '@/app/shell/AppShell.js';
import { useSessionAttach, useSessionQueue } from '@/features/conversation/application/index.js';
import { sessionMaterializationPending } from '@/features/conversation/model/index.js';
import { useSettingsPorts } from '@/app/composition/use-settings-ports.js';
import { useSummon } from '@/features/launchpad/application/index.js';
import { useMentionCandidates } from '@/features/mention-sources/index.js';
import { avatarsByAgentOf } from '@/features/launchpad/model/index.js';
import { useWorkspaceFiles } from '@/features/workspaces/application/index.js';
import { canControlDesktopSystem } from '@/platform/desktop/desktop-system.js';
import { reportTo } from '@/shared/lib/report-error.js';
import { useSurfaceContexts } from './use-surface-contexts.js';

/**
 * 等多久才画那张启动过渡页。
 *
 * **200 毫秒**是"人开始觉得没反应"的量级：短于它的等待，画出来只是一次没来由的跳动；
 * 长于它的，界面在那儿而数据是空的，看起来就是卡住了。这个数写在这里而不是散在调用点，
 * 是因为它是一条产品判断，不是某一次渲染的参数。
 */
/*
 * **一份常量空名册。** `?? []` 每次渲染都新建一个数组，而 `useSettingsPorts` 按名册
 * 记忆几个端口——那会让端口的身份跟着每一次渲染变。
 */
const NO_WORKSPACES = [] as const;

export function AppWorkspace(props: AppProps) {
  // 初始值走惰性那一档：写成实参的话它每帧都求值一遍（含一次存储读取），再被丢掉。
  const [state, rawDispatch] = useReducer(reduceApp, props.initial, initialStateFrom);
  const [live, dispatchLive] = useReducer(reduceLive, undefined, emptyLive);
  const dispatch = useGuardedAppDispatch(rawDispatch, state, live.pluginCatalog);
  const { currentRef, routeRef } = useWorkspaceRefs(state);
  const liveDispatch = useCallback(
    (action: LiveAction) => {
      dispatchLive(action);
      /*
       * **这里只认 `frame`，不认 `frames`，而那是对的。**
       *
       * 批量那一档只在 `attach` 之后产生，而 `attach` 只对**已经是当前**的那条会话发生
       * （`use-session-attach.ts`）——它要跟的那个"跟过去"因此早就发生过了。写成第三处
       * 按类型分流的地方却不同步，是 `envelope.ts` 的 `wireEnvelope` 点名要防的坑，
       * 所以这条不同步是**记下来的**，不是漏掉的。
       */
      if (action.type === 'envelope' && action.envelope.type === 'frame') {
        /*
         * **只在"用户没在看别的东西"时才跟过去。**
         *
         * `select-session` 会强制 `route: 'transcript'`（`app-state.ts`），而流式
         * 输出期间 delta 每秒几十条。原来的条件是"当前会话的帧就跟"，于是用户点进
         * 资料库 / 连接 / 流程，下一帧就把他弹回对话页——那几个页面在模型说话
         * 期间事实上不可达。
         *
         * 从起始页跟过去仍然要保留：那正是"刚发完一句话，画面转到对话里"。
         * **但只跟当前这条**——只写"在起始页就跟"的话，用户点了新建回到起始页时，
         * 上一条还在流式输出的会话每来一帧都把他拽回去。那不是修好了劫持，
         * 是把它换了个方向（实测复现）。
         */
        const sessionId = action.envelope.sessionId;
        if (shouldFollowSession(routeRef.current, currentRef.current, sessionId)) {
          dispatch({ type: 'select-session', sessionId });
        }
      }
    },
    [currentRef, routeRef, dispatch],
  );
  const bridge = useHostRuntime(props.bridge, liveDispatch);
  const { workspaceService, preferenceService, catalogService, conversationService } =
    useAppServices(bridge);
  /*
   * **启动过渡页：只认"还没连上过第一次"。**
   *
   * 判据取 `connectedOnce` 而不是 `bridge === undefined`，两者的差别在**断线之后**：
   * 那时界面里已经有东西了（上一次拿到的工作区、会话、转录都还在屏幕上），用一张
   * 过渡页把它们整个盖掉，等于因为一次可能几百毫秒就恢复的抖动，把用户正在读的内容
   * 抢走。断线该走的是通报那条路——壳会重启后台服务并派一条过来，那条消息说得出
   * "是还没连上、崩了、还是正在重启"，而这张幕布一个字都说不出。
   *
   * 阈值 200 毫秒：短于它的等待当作没发生过，否则快的机器上它只闪一下，比不画更糟
   * （完整论证在 `use-delayed-flag.ts`）。
   */
  /*
   * **订这一条，就订这一条。** 开场把工作区里每条会话都订上，等于让宿主把整个工作区的
   * 历史投影过来（理由与实测数字写在 `use-session-attach.ts`）。
   */
  useSessionAttach(conversationService, state.currentSessionId);
  const composerShortcutSaver = composerShortcutSaverOf(bridge, dispatchLive);
  const desktopPreferences = desktopPreferencePortsOf(bridge, dispatchLive);
  const actions = useHostActions(bridge, live.openedWorkspaceId, dispatchLive);
  const retryPluginCommands = usePluginCommandsRetry(bridge, dispatchLive);
  useCatalogInvalidation(bridge, live.openedWorkspaceId ?? '', live.catalogRevision, dispatchLive);
  /*
   * 外观存不下去时**说出来**。走已有的 `SubmitError` 出口，不新造一处提示。
   *
   * 没有这句话时的形态（实测）：sidecar 崩了，主题图在界面上立刻生效、刷新之后
   * 全没了，而界面、控制台、日志三处一句错都没有。用户会以为是主题功能坏了，
   * 真正坏的是宿主进程。
   */
  const appearanceFailed = useAppearanceFailure(dispatchLive);
  useRouteFallback(state.route, live.pluginCatalog, live.bootstrapped, dispatch);
  const configCrumb = usePluginConfigCrumb(state, live.pluginCatalog, live.capabilities, dispatch);
  const { wallpaper, surface, pluginNav, pluginRoute, sessions } = useRootVisuals(
    preferenceService,
    state,
    dispatch,
    live,
    appearanceFailed,
  );
  /*
   * **窗口在后台时把要紧的事告诉用户。** 一次运行停在 `needs-input` 等批准，而用户
   * 切走了——他不知道，运行就停在那儿。什么时候该弹在 `notify-policy.ts`，
   * 怎么发在 `notify.ts`；这里只负责让它看得见会话状态。
   */
  useSessionNotifications(sessions, live.clientNotifications && !canControlDesktopSystem(window));
  useDesktopPreferenceSynchronization({
    bridge,
    bootstrapped: live.bootstrapped,
    keepAwake: live.keepAwake,
    dispatch: dispatchLive,
  });
  const current = sessions.find((session) => session.sessionId === state.currentSessionId);
  const { runs: historicalRuns, ready: historyReady } = useHistoryRuns(
    bridge,
    state.currentSessionId,
    state.workspaceId,
    current?.phase,
  );
  const transcript = transcriptOf(live.transcripts, state.currentSessionId, props.transcript);
  const workspaces = live.connected ? live.workspaces : (props.workspaces ?? NO_WORKSPACES);
  const models = live.connected ? live.models : (props.models ?? []);
  const currentModelId = live.currentModelId ?? props.currentModelId ?? null;
  const modelPurposeOptions = modelPurposeOptionsOf(live.capabilities);
  /*
   * **一打开就带着一个工作区**：上次选的那个，没有就第一个。
   *
   * 启动路径其实早就算出了该开哪一个（`loadWorkspaceScope` 的
   * `remembered ?? workspaces[0]`），但那个结论只灌进 live 状态的 `openedWorkspaceId`，
   * 而 reducer 那一份（`state.workspaceId`）要等用户手点才有值——**两份真相分了家**。
   *
   * 于是每个消费者各自回落，而漏掉回落的那个坏掉且不报错。实测原话是用户连着三次报
   * 「还是选不到成员组」：成员组选择器发的是裸的空串，宿主拒
   * `workspaceId 必须是非空字符串`，应用侧 `catch` 吞掉错误返回空表，屏幕上看起来
   * 就像"这个工作区里没有成员组"。整条链上没有一处报错。
   *
   * **只在 reducer 还没有值时补**：用户点过之后以他点的为准，开场默认不许盖回去。
   */
  useWorkspaceSelection(state.workspaceId, live.openedWorkspaceId, dispatch);
  /*
   * 专家与专家团。**一份，五处用**（目录页 / `/` / `+` / 芯片 / 看板）——各处自己
   * 再取一次的后果是「芯片说带着甲、`/` 里标着当前是乙」，而两处都不会报错。
   *
   * 「这一段带着谁」在界面上**只有这一份**：成员组是它的第二种取值（宿主那边互斥落在
   * 同一个字段上），因此下面那份成员组清单只管"能选什么"，选中与当下带谁都走这里。
   */
  const summon = useSummon({
    service: catalogService,
    workspaceId: state.workspaceId,
    sessionId: state.currentSessionId,
    onError: reportPluginErrorTo(dispatchLive, () => live.pluginCatalog),
  });
  // 当前会话排着的那些话。没连上后台服务、或还没有当前会话时是 `undefined`（那一档不摆）。
  const queue = useSessionQueue(
    conversationService,
    state.currentSessionId,
    live.queues,
    // 宿主拒绝（那一项刚被放行 / 带着预先批准）与异常都从这里说出去，不静默。
    reportTo(dispatchLive),
    // “编辑”借用唯一的主输入框，原项仍在队列中，继续复用附件、扩展能力、专家与斜杠能力。
    (text) => dispatch({ type: 'compose-prompt', text, keepRoute: true }),
  );
  /*
   * **运行期那三处的头像表，从召唤目录派生**（转录里的派生运行行、组内成员行、
   * 活动面板的行——它们手里只有一个专家名）。
   *
   * 与目录页吃的是同一份 `summon`，不另取一次：另取的结果是两份目录各自刷新，
   * 而漂移的现象是"目录页上这位有脸，跑起来没有"。
   */
  const agentAvatars = useMemo(
    () => avatarsByAgentOf({ experts: summon.experts, groups: summon.groups }),
    [summon.experts, summon.groups],
  );
  const mentions = useMentionCandidates({
    bridge,
    catalog: live.pluginCatalog,
    switches: live.capabilities,
    scope: {
      workspaceId: state.workspaceId,
      sessionId: state.currentSessionId ?? undefined,
      summon: summon.summoned,
    },
  });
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
  const createConversation = conversationTaskHandlerOf({
    bridge,
    workspaceId: state.workspaceId,
    workspaces: live.workspaces,
    dispatch,
    dispatchLive,
    onSummon: summon.onSummon,
  });
  const collaborationTask = collaborationTaskHandlerOf({
    bridge,
    state,
    currentModelId,
    workspaces: live.workspaces,
    dispatch,
    dispatchLive,
    onSummonInSession: summon.onSummonInSession,
  });
  // 通道没连上时这几样各自降级成什么，理由逐条写在 `live-fallbacks.ts`。
  const { modelChannels, pagePreview } = liveFallbacks(live);
  /*
   * 这里曾经再回落一次 `live.workspaces[0]`。**删掉了**：上面那条效应一落，
   * `state.workspaceId` 就是唯一真相，而两处各写一份"该开哪一个"的规则必然漂移
   * ——漂移的那一刻，屏幕上这一格与发给宿主的那个标识会指向不同的工作区。
   */
  /*
   * 用户放进这个工作区的那些文件（`uploads/`）——`@` 候选的第二类。
   *
   * **与 `files` 分开取**：那一份是产物（模型的产出，按会话过滤），这一份是用户
   * 给模型的输入，两者的生命周期、来路与过滤规则都不一样。合成一份的后果就是这次
   * 修的缺陷：用户放进去的文件挑不到，且屏幕上没有一处说得出为什么。
   *
   * **它不进开场那一轮拉取**（`loadWorkspaceScope`）：文件是在文件管理器里放的，
   * 拉一次就存着等于把缺陷保留一半。改成打开选择器时现问（`use-workspace-files.ts`）。
   */
  const workspaceFiles = useWorkspaceFiles(workspaceService, state.workspaceId);
  /*
   * 统计、自检、inspect 三件事。**与 `actions` 分开**：那一份要求已经打开了一个
   * 工作区，而这三样跨全部工作区，一个都没打开时它们照样答得出话——而那正是最
   * 需要自检的时候（见 `use-observability.ts`）。
   */
  const diagnostics = useWorkspaceDiagnostics(bridge, state.workspaceId, live);
  const appearance = useAppearanceSurfacePort(state, dispatch, preferenceService);
  const conversationOverlays = useConversationOverlays(live, current, dispatch);
  // 安全、归档这几格与诊断一样由设置页按需读取。
  const settingsPorts = useSettingsPorts(bridge, state.workspaceId, liveDispatch, workspaces);
  // 插件目录与平台端口：设置弹窗的插件格与输入框工具条共用同一份。
  const pluginPlatform = { pluginCatalog: live.pluginCatalog, appearance, bridge };

  const liveAssets = useLaunchpadAssets(live.experts, state.workspaceId);
  const assets = live.connected ? liveAssets : (props.assets ?? []);
  const composerPlacement = composerPlacementOf(state.route);
  const {
    handleSelectModel,
    handleCreateWorkspace,
    handleSelectWorkspace,
    handleBrowseHistory,
    handleNew: handleNativeNew,
    handleNewWithModel,
    workspaceManagement,
    handleSend,
    handleStop,
    handleAnswer,
    handleModelAction,
    handleSaveName,
  } = useGuardedWorkspaceCommands({
    bridge,
    state: { ...state, sessions: live.connected ? live.sessions : state.sessions },
    transcripts: live.transcripts,
    current,
    workspaces: live.workspaces,
    dispatch: rawDispatch,
    dispatchLive,
    onSend: props.onSend,
  });
  // 身份稳定的那几样派生值，理由在 `use-root-derivations.ts`。
  // 本会话的文件与打开它们的口子，一律按 owner 路由（`use-conversation-files.ts`）。
  const fileState = useConversationFileState(bridge, live, props, transcript, {
    sessionId: state.currentSessionId,
    dispatchLive,
  });
  const historicalColumns = useHistoricalColumns(historicalRuns);
  const derivedLogs = useDerivedLogPort(bridge, state.workspaceId, state.currentSessionId);
  const onOpenLocalPage = useLocalPagePreview(state.currentSessionId, liveDispatch);
  const composeHandlers = useComposeHandlers(
    bridge,
    state.workspaceId,
    workspaces,
    dispatch,
    liveDispatch,
  );
  const navigation = useWorkspaceNavigation({
    files: fileState.files,
    pagePreview,
    fileActions: fileState.actions,
    onStop: handleStop,
    current: current,
    state: { ...state, sessions },
    dispatch: dispatch,
    onNew: handleNativeNew,
  });
  const fileColumn = useWorkspaceFileColumn(state, bridge);
  const holder = useWorkspaceHolderGate(
    { bridge, state, live, current, dispatch, dispatchLive },
    () => handleNativeNew(),
  );
  return (
    <PluginInputRequestSurfaces bridge={bridge} catalog={live.pluginCatalog}>
      <AppProviders
        scheme={state.scheme}
        modelChannels={modelChannels}
        typeSize={state.typeSize}
        wallpaper={wallpaper}
        surface={surface}
        bridge={bridge}
        workspaceService={workspaceService}
        avatars={agentAvatars}
        pluginCatalog={live.pluginCatalog}
        onOpenLocalPage={onOpenLocalPage}
        surfaceContexts={useSurfaceContexts(live)}
      >
        <AutomaticUpdateScheduler />
        <WorkspacePreferences {...{ bridge, state, dispatch, onNew: handleNativeNew, live }} />
        <TaskWorkspaceServices
          {...{ bridge, appearance, workspaces, models, activeRoute: state.route }}
          navigate={handleBrowseHistory}
          runtimeControls={props.taskRuntimeControls}
          sidebarCollapsed={navigation.sidebarCollapsed}
          sandboxMode={state.sandboxMode}
          sessionId={state.currentSessionId}
          workspaceId={state.workspaceId}
          dispatch={rawDispatch}
          dispatchLive={dispatchLive}
          live={live}
          currentModelId={currentModelId}
          modelChannels={modelChannels}
          modelPurposeOptions={modelPurposeOptions}
        >
          <AppShell
            settingsOpen={state.overlay === 'settings' || configCrumb !== undefined}
            scheme={state.scheme}
            connected={live.connected}
            sidebarCollapsed={navigation.sidebarCollapsed}
            compactViewport={navigation.compactViewport}
            compactSidebarOpen={navigation.compactSidebarOpen}
            onDismissSidebar={() => navigation.setCompactSidebarOpen(false)}
            titlebarTools={
              <ShellNavigationTools
                hidden={state.overlay === 'settings' || configCrumb !== undefined}
                state={{ ...state, sessions }}
                catalog={live.pluginCatalog}
                {...{ dispatch, workspaces }}
                navigate={handleBrowseHistory}
                collapsed={navigation.sidebarCollapsed}
                actions={navigation.commands}
              />
            }
            sidebar={
              <AppSidebar
                displayName={live.userName}
                additionalNav={pluginNav}
                loading={!live.bootstrapped}
                state={navigation.sidebarState}
                dispatch={dispatch}
                workspaces={workspaces}
                onNew={handleNativeNew}
                {...workspaceManagement}
                onSelectWorkspace={handleSelectWorkspace}
                onCreateWorkspace={handleCreateWorkspace}
                {...sidebarHandlers(actions, (sessions) =>
                  dispatch({ type: 'sessions', sessions }),
                )}
              />
            }
            overlays={
              <>
                <LazyAppSettings
                  open={state.overlay === 'settings'}
                  {...settingsPanelPropsOf({ ...state, sessions }, dispatch, {
                    diagnostics: diagnostics,
                    models: models,
                    modelChannels: modelChannels,
                    currentModelId: currentModelId,
                    modelPurposeOptions,
                    lastError: live.lastError,
                    onModelAction: handleModelAction,
                    userName: live.userName,
                    onSaveName: handleSaveName,
                    keepAwake: live.keepAwake,
                    clientNotifications: live.clientNotifications,
                    ...desktopPreferences,
                    onSaveComposerSendShortcut: composerShortcutSaver,
                    // 设置端口与名册整体递过去，避免新增一格就拉长这份贴着 500 行上限的文件。
                    ...settingsPorts,
                    ...pluginPlatform,
                    capabilities: live.capabilities,
                  })}
                />
                <WorkspaceOverlays
                  state={state}
                  dispatch={dispatch}
                  sessions={sessions}
                  workspaces={workspaces}
                  {...{ fileState, pluginNav }}
                  bridge={bridge}
                  actions={actions}
                  navigation={navigation}
                  transcriptRows={transcript.rows}
                  onSelectWorkspace={handleSelectWorkspace}
                  onStop={handleStop}
                />
              </>
            }
          >
            <PluginFeedbackLayer
              clientNotifications={live.clientNotifications}
              {...panelLayerPropsOf(dispatch, appearance, bridge, live.pluginCatalog, current)}
            >
              <ConversationWorkspace
                conversationReady={
                  !bridge || (live.readySessions.has(state.currentSessionId ?? '') && historyReady)
                }
                routeLayout={pluginRoute.layout}
                catalogPage={configCrumb === undefined && pluginRoute.catalogPage}
                queuedItems={queue?.items ?? []}
                onAnswer={handleAnswer}
                sendShortcut={state.composerSendShortcut}
                composerPlacement={composerPlacement}
                userName={live.userName}
                {...{ current, transcript, onReply: composeHandlers.onReply }}
                {...historicalColumns}
                {...fileState.conversationProps}
                conversationService={conversationService}
                overlays={{ appearance, bridge, ...conversationOverlays }}
                derivedSessionLog={derivedLogs}
                summon={summon}
                actions={actions}
                {...{ route: state.route, sessionId: state.currentSessionId }}
                workspace={workspaces.find((workspace) => workspace.id === state.workspaceId)}
                view={navigation}
                workspaceFiles={fileColumn.files}
                onOpenWorkspaceFiles={fileColumn.open}
                localReferences={fileColumn.references}
                {...fileColumn.attachmentPreviewProps}
                {...fileState.openSurfaceProps(dispatch)}
                header={({ inspectorOpen, onToggleInspector, overlayActions }) => (
                  <WorkspaceHeader
                    connected={live.connected}
                    {...identityProps(live.pluginCatalog, bridge, appearance)}
                    surfaceOwnsHeading={pluginRoute.headingOwner === 'surface'}
                    {...(pluginRoute.title === undefined ? {} : { routeTitle: pluginRoute.title })}
                    subpage={configCrumb}
                    current={current}
                    navigation={{ state }}
                    {...{ inspectorOpen, onToggleInspector }}
                    overlayActions={overlayActions}
                  />
                )}
                composer={
                  <AppComposerDock
                    runs={live.runs[current?.sessionId ?? ''] ?? []}
                    transcriptRows={transcript?.rows ?? []}
                    holder={holder.notice}
                    holderId={holder.holderId}
                    {...composerBandsOf(
                      appearance,
                      bridge,
                      live.pluginCatalog,
                      current,
                      transcript.lastSeq,
                    )}
                    state={{
                      workspaceId: state.workspaceId,
                      currentSessionId: state.currentSessionId,
                      sandboxMode: state.sandboxMode,
                      pendingPrompt: state.pendingPrompt,
                      composerSendShortcut: state.composerSendShortcut,
                      appShortcuts: { stopGeneration: state.appShortcuts.stopGeneration },
                    }}
                    dispatch={dispatch}
                    placement={composerPlacement}
                    workspaces={workspaces}
                    files={fileState.files}
                    models={models}
                    currentModelId={currentModelId}
                    current={current}
                    materializationPending={sessionMaterializationPending(
                      live.materializationPendingSessions,
                      state.currentSessionId,
                    )}
                    beforeComposer={pluginComposerAddonsOf(
                      appearance,
                      bridge,
                      live.pluginCatalog,
                      current,
                      transcript.lastSeq,
                    )}
                    lastError={live.lastError}
                    onSend={handleSend}
                    onStop={handleStop}
                    onAnswer={handleAnswer}
                    onSelectWorkspace={handleSelectWorkspace}
                    onCreateWorkspace={handleCreateWorkspace}
                    onSelectModel={handleSelectModel}
                    onStartWithModel={handleNewWithModel}
                    onSaveComposerSendShortcut={composerShortcutSaver}
                    toolbarAddons={pluginComposerToolbarOf(
                      pluginPlatform,
                      current,
                      transcript.lastSeq,
                      workspaces.find((workspace) => workspace.id === state.workspaceId),
                    )}
                    {...workspaceRevealProps(actions)}
                    assets={assets}
                    actions={actions}
                    submitError={submitErrorOf({
                      live,
                      bridge,
                      sessionId: state.currentSessionId,
                      sandboxMode: state.sandboxMode,
                      dispatchLive,
                    })}
                    mentions={mentions}
                    summon={summon}
                    queue={withQueueRestoring(queue, live.queueRestoring, state.currentSessionId)}
                    workspaceFiles={workspaceFiles}
                    /*
                     * **插件命令进输入框那一路。** 拦下命令的落点只有一个（提交那一下），
                     * 而这里是它唯一的入口——不接的话 `AppComposer` 的 `commands` 永远是缺省的
                     * 空数组，每一条插件命令都会被判成"未注册"然后原样发给模型，且不报错。
                     */
                    commands={live.pluginCommands.commands}
                  />
                }
                error={
                  composerPlacement === 'hidden' ? <SubmitError message={live.lastError} /> : null
                }
                management={
                  <WorkspaceRoutes
                    navigate={handleBrowseHistory}
                    appearance={appearance}
                    actions={actions}
                    workspaces={workspaces}
                    onSelectWorkspace={handleSelectWorkspace}
                    keepAwake={live.keepAwake}
                    onSaveKeepAwake={desktopPreferences.onSaveKeepAwake}
                    experts={live.experts}
                    capabilities={live.capabilities}
                    pluginCatalog={live.pluginCatalog}
                    models={models}
                    pluginCommands={live.pluginCommands}
                    pluginCommandsRead={live.pluginCommandsRead}
                    onRetryPluginCommands={retryPluginCommands}
                    dispatch={dispatch}
                    summon={summon}
                    onCreateConversation={createConversation}
                    onSubmitCollaboration={collaborationTask}
                    assets={assets}
                    state={{ ...state, sessions }}
                    bridge={bridge}
                    {...composeHandlers}
                  />
                }
              />
            </PluginFeedbackLayer>
          </AppShell>
        </TaskWorkspaceServices>
      </AppProviders>
    </PluginInputRequestSurfaces>
  );
}
