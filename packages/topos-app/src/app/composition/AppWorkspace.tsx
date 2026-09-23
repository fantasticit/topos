import { libraryTaskHandler } from '@/app/composition/compose-library-task.js';
import { WorkspaceHeader } from './AssistantWorkbar.js';
import { AppComposerDock } from './AppComposerDock.js';
import { usePluginNav } from '@/app/bootstrap/use-plugin-nav.js';
import { useWorkspaceSelection } from './use-workspace-selection.js';
import { appearanceSnapshotOf, useWorkspaceAppearance } from './use-workspace-appearance.js';
import { useExternalWorkflow, lastExternalInputOf } from './use-external-workflow.js';
import { McpSetupRequests } from '@/app/composition/McpSetupRequests.js';
import { composerShortcutSaverOf } from '@/app/composition/composer-shortcut-saver.js';
import { transcriptOf, workTreeOf } from '@/app/composition/conversation-selection.js';

import { type AppProps } from '@/app/app-props.js';
import { AppProviders } from '@/app/composition/AppProviders.js';
import { LazyAppSettings, LazyAutomationDiagnostics } from '@/app/composition/lazy-overlays.js';
import { ConversationWorkspace } from '@/app/composition/ConversationWorkspace.js';
import { WorkspaceRoutes } from '@/app/composition/WorkspaceRoutes.js';
import {
  composerPlacementOf,
  shouldFollowSession,
  submitErrorOf,
  summonTaskHandlerOf,
  sidebarHandlers,
  workspaceRevealProps,
} from '@/app/composition/app-flows.js';
import { collaborationTaskHandlerOf } from '@/app/composition/collaboration-task-flow.js';
import { assistantSettingsOf, settingsPanelPropsOf } from '@/app/composition/settings-panel.js';
import { useConnectorPort, useEnableMcp } from '@/app/composition/use-enable-mcp.js';
import { WorkspaceOverlays } from '@/app/composition/WorkspaceOverlays.js';
import { liveFallbacks } from '@/app/composition/live-fallbacks.js';
import { createWorkspaceCommands, useAppAssetCatalogRefresh } from './workspace-commands.js';
import { useWorkspaceNavigation } from '@/app/composition/use-workspace-navigation.js';
import { useWorkspaceFileColumn } from '@/app/composition/use-workspace-file-column.js';
import { AppOnboarding } from '@/app/onboarding/AppOnboarding.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import {
  contextUsageLoader,
  createConversationService,
} from '@/features/conversation/data/index.js';
import { SubmitError } from '@/features/conversation/index.js';
import { createDiagnosticsPort } from '@/features/diagnostics/data/index.js';
import { createPreferenceService } from '@/features/preferences/data/index.js';
import { createSkillCatalogService } from '@/features/skill-catalog/data/index.js';
import { createWorkspaceService } from '@/features/workspaces/data/index.js';
import { useCallback, useMemo, useReducer, useRef } from 'react';

import { StartupCurtain } from '@/app/bootstrap/StartupCurtain.js';
import { useHostRuntime } from '@/app/bootstrap/use-host.js';
import { initialState, reduceApp } from '@/app/composition/app-state.js';
import {
  desktopPreferencePortsOf,
  useDesktopBackgroundSynchronization,
} from '@/app/composition/desktop-preferences.js';
import { emptyLive, reduceLive, type LiveAction } from '@/app/composition/live-state.js';
import {
  useComposeHandlers,
  useDiagnosticsWithRuns,
  useHistoricalColumns,
  useInputHistory,
  useLaunchpadAssets,
  useLocalPagePreview,
  useRetrievalPorts,
  useSubagentLogPort,
} from '@/app/composition/use-root-derivations.js';
import { useHistoryRuns } from '@/app/composition/use-history-durations.js';
import { useHostActions } from '@/app/composition/use-host-actions.js';
import { useSessionNotifications } from '@/app/composition/use-notify.js';
import { useSessionLibrary } from '@/app/composition/use-session-library.js';
import { AppShell } from '@/app/shell/AppShell.js';
import { NativeWindowControls } from '@/app/shell/WindowControls.js';
import {
  useSessionAttach,
  useSessionQueue,
  useTeamBoardRefresh,
} from '@/features/conversation/application/index.js';
import { emptyTranscript, titledSessions } from '@/features/conversation/model/index.js';
import { createMcpPort } from '@/features/mcp/data/index.js';
import { useSettingsPorts } from '@/app/composition/use-settings-ports.js';
import { useAppearanceSync } from '@/features/preferences/application/index.js';
import {
  useDormantSkills,
  useSummon,
  useTeamPicker,
} from '@/features/skill-catalog/application/index.js';
import { avatarsByAgentOf } from '@/features/skill-catalog/model/index.js';
import { useWorkspaceFiles } from '@/features/workspaces/application/index.js';
import { canControlDesktopSystem } from '@/platform/desktop/desktop-system.js';
import { reportTo } from '@/shared/lib/report-error.js';
import { useStartupCurtain } from '@/shared/lib/use-delayed-flag.js';

/**
 * 等多久才画那张启动过渡页。
 *
 * **200 毫秒**是"人开始觉得没反应"的量级：短于它的等待，画出来只是一次没来由的跳动；
 * 长于它的，界面在那儿而数据是空的，看起来就是卡住了。这个数写在这里而不是散在调用点，
 * 是因为它是一条产品判断，不是某一次渲染的参数。
 */
const STARTUP_CURTAIN_DELAY_MS = 200;

/*
 * **一份常量空名册。** `?? []` 每次渲染都新建一个数组，而 `useSettingsPorts` 按名册
 * 记忆几个端口——那会让端口的身份跟着每一次渲染变。
 */
const NO_WORKSPACES = [] as const;

const initialStateOr = (initial: AppProps['initial']) => initial ?? initialState();

export function AppWorkspace(props: AppProps) {
  // 初始值走惰性那一档：写成实参的话它每帧都求值一遍（含一次存储读取），再被丢掉。
  const [state, dispatch] = useReducer(reduceApp, props.initial, initialStateOr);
  const [live, dispatchLive] = useReducer(reduceLive, undefined, emptyLive);
  const currentRef = useRef(state.currentSessionId);
  currentRef.current = state.currentSessionId;
  const routeRef = useRef(state.route);
  routeRef.current = state.route;
  const liveDispatch = useCallback((action: LiveAction) => {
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
       * 资料库 / 连接器 / 工作流，下一帧就把他弹回对话页——那几个页面在模型说话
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
  }, []);
  const bridge = useHostRuntime(props.bridge, liveDispatch);
  const workspaceService = useMemo(() => createWorkspaceService(bridge), [bridge]);
  const preferenceService = useMemo(() => createPreferenceService(bridge), [bridge]);
  const catalogService = useMemo(() => createSkillCatalogService(bridge), [bridge]);
  const conversationService = useMemo(() => createConversationService(bridge), [bridge]);
  useAppAssetCatalogRefresh(catalogService, live.openedWorkspaceId, live.skills, dispatchLive);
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
  const starting = useStartupCurtain(bridge !== undefined, STARTUP_CURTAIN_DELAY_MS);
  /*
   * **订这一条，就订这一条。** 开场把工作区里每条会话都订上，等于让宿主把整个工作区的
   * 历史投影过来（理由与实测数字写在 `use-session-attach.ts`）。
   */
  useSessionAttach(conversationService, state.currentSessionId);
  /*
   * **这条会话产出了什么，也只问这条。** 开场那次全量拉取实测答出 32532 行、13.4 MB，
   * 而它在开场没有任何消费者（理由与时序写在 `use-session-library.ts`）。
   */
  useSessionLibrary(bridge, state.currentSessionId, dispatchLive);
  const composerShortcutSaver = composerShortcutSaverOf(bridge, dispatchLive);
  const desktopPreferences = desktopPreferencePortsOf(bridge, dispatchLive);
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
  useAppearanceSync(preferenceService, appearanceSnapshotOf(state), dispatch, appearanceFailed);
  const { wallpaper, surface } = useWorkspaceAppearance(state);
  const pluginNav = usePluginNav(live.capabilities, live.bootstrapped, state.scheme);
  const sessions = titledSessions(
    live.connected ? live.sessions : state.sessions,
    live.transcripts,
  );
  /*
   * **窗口在后台时把要紧的事告诉用户。** 一次运行停在 `needs-input` 等批准，而用户
   * 切走了——他不知道，运行就停在那儿。什么时候该弹在 `notify-policy.ts`，
   * 怎么发在 `notify.ts`；这里只负责让它看得见会话状态。
   */
  useSessionNotifications(sessions, live.clientNotifications && !canControlDesktopSystem(window));
  useDesktopBackgroundSynchronization({
    bridge,
    bootstrapped: live.bootstrapped,
    enabled: live.keepAwake,
    dispatch: dispatchLive,
  });
  const current = sessions.find((session) => session.sessionId === state.currentSessionId);
  /*
   * **这一份要记住，不能每次渲染现造。**
   *
   * 它从前直接写在 JSX 里（`{...contextUsageLoader(...)}`），于是每重画一次就是一个
   * 新函数。`ContextUsagePopover` 把 `load` 的身份当作"换了哪条会话"的判据——它只能
   * 这么判——于是每次重画都被当成换了会话：清空、重拉。模型流式输出期间每秒重画几十
   * 次，展开着的面板便一直在塌陷与撑开之间跳，用户报的**抖动**就是它。
   *
   * 依赖正是那三样真正决定"问哪条会话"的东西；它们不变时这一份就不变。
   */
  const contextUsage = useMemo(
    () => contextUsageLoader(bridge, state.workspaceId, state.currentSessionId),
    [bridge, state.workspaceId, state.currentSessionId],
  );
  const historicalRuns = useHistoryRuns(bridge, state.currentSessionId, state.workspaceId);
  const transcript = transcriptOf(live.transcripts, state.currentSessionId, props.transcript);
  const workTree = workTreeOf(live.workTrees, state.currentSessionId);
  const workspaces = live.connected ? live.workspaces : (props.workspaces ?? NO_WORKSPACES);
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
  useWorkspaceSelection(state.workspaceId, live.openedWorkspaceId, dispatch);
  /*
   * 专家与专家团。**一份，五处用**（目录页 / `/` / `+` / 芯片 / 看板）——各处自己
   * 再取一次的后果是「芯片说带着甲、`/` 里标着当前是乙」，而两处都不会报错。
   *
   * 「这一段带着谁」在界面上**只有这一份**：团队是它的第二种取值（宿主那边互斥落在
   * 同一个字段上），因此下面那份团队清单只管"能选什么"，选中与当下带谁都走这里。
   */
  const summon = useSummon({
    service: catalogService,
    workspaceId: state.workspaceId,
    sessionId: state.currentSessionId,
    onError: reportTo(dispatchLive),
  });
  // 当前会话排着的那些话。没连上后台服务、或还没有当前会话时是 `undefined`（那一档不摆）。
  const queue = useSessionQueue(
    conversationService,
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
   * **运行期那三处的头像表，从召唤目录派生**（转录里的子代理行、团队成员行、
   * 活动面板的行——它们手里只有一个专家名）。
   *
   * 与目录页吃的是同一份 `summon`，不另取一次：另取的结果是两份目录各自刷新，
   * 而漂移的现象是"目录页上这位有脸，跑起来没有"。
   */
  const agentAvatars = useMemo(
    () => avatarsByAgentOf({ experts: summon.experts, teams: summon.teams }),
    [summon.experts, summon.teams],
  );
  const teamPicker = useTeamPicker({
    service: catalogService,
    workspaceId: state.workspaceId,
    summon,
    onError: reportTo(dispatchLive),
  });
  /*
   * 技能页上那句「另有 N 个技能由已安装的专家提供」。**自带技能跟着主人走**那条裁决
   * 的必要配套：没有它，用户装了一批专家包而技能页上一份都不出现，且那是一片正常的
   * 空白（`use-dormant-skills.ts` 的头注释里有全文）。
   */
  const dormantSkills = useDormantSkills({
    service: catalogService,
    onError: reportTo(dispatchLive),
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
  const summonTask = summonTaskHandlerOf({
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
  const { library, libraryOmitted, modelChannels, pagePreview } = liveFallbacks(live, props);
  /*
   * 这里曾经再回落一次 `live.workspaces[0]`。**删掉了**：上面那条效应一落，
   * `state.workspaceId` 就是唯一真相，而两处各写一份"该开哪一个"的规则必然漂移
   * ——漂移的那一刻，屏幕上这一格与发给宿主的那个标识会指向不同的工作区。
   */
  const workspaceId = state.workspaceId;
  /*
   * 用户放进这个工作区的那些文件（`uploads/`）——`@` 候选的第二类。
   *
   * **与 `library` 分开取**：那一份是产物（模型的产出，按会话过滤），这一份是用户
   * 给模型的输入，两者的生命周期、来路与过滤规则都不一样。合成一份的后果就是这次
   * 修的缺陷：用户放进去的文件挑不到，且屏幕上没有一处说得出为什么。
   *
   * **它不进开场那一轮拉取**（`loadWorkspaceScope`）：文件是在文件管理器里放的，
   * 拉一次就存着等于把缺陷保留一半。改成打开选择器时现问（`use-workspace-files.ts`）。
   */
  const workspaceFiles = useWorkspaceFiles(workspaceService, workspaceId);
  /*
   * 统计、自检、inspect 三件事。**与 `actions` 分开**：那一份要求已经打开了一个
   * 工作区，而这三样跨全部工作区，一个都没打开时它们照样答得出话——而那正是最
   * 需要自检的时候（见 `use-observability.ts`）。
   */
  const diagnostics = useDiagnosticsWithRuns(
    useMemo(() => createDiagnosticsPort(bridge, workspaceId), [bridge, workspaceId]),
    live.runs,
  );
  // 长期记忆与诊断一样由设置页按需读取；用户级在没选工作区时仍然可见。
  const settingsPorts = useSettingsPorts(bridge, workspaceId, liveDispatch, workspaces);
  const mcp = useMemo(() => createMcpPort(bridge, live.capabilities), [bridge, live.capabilities]);
  const enableMcp = useEnableMcp(bridge, dispatchLive);

  const connectors = useConnectorPort(bridge);

  const liveAssets = useLaunchpadAssets(live.skills, live.experts, workspaceId);
  const assets = live.connected ? liveAssets : (props.assets ?? []);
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
    conversationService,
    state.currentSessionId,
    transcript ?? emptyTranscript(),
    summonedTeam,
    live.board,
    workspaceId,
    dispatchLive,
  );
  const {
    handleSelectModel,
    handleCreateWorkspace,
    handleSelectWorkspace,
    handleNew: handleNativeNew,
    workspaceManagement,
    handleSend,
    handleStop,
    handleAnswer,
    handleModelAction,
    handleSaveName,
  } = createWorkspaceCommands({
    bridge,
    state: { ...state, sessions: live.connected ? live.sessions : state.sessions },
    transcripts: live.transcripts,
    current,
    workspaces: live.workspaces,
    dispatch,
    dispatchLive,
    onSend: props.onSend,
    onRetrieve: props.onRetrieve,
  });
  // 身份稳定的那几样派生值，理由在 `use-root-derivations.ts`。
  const { handleRetrieve, handleThumbnail } = useRetrievalPorts(bridge, props.onRetrieve);
  const historicalColumns = useHistoricalColumns(historicalRuns);
  const subagentLog = useSubagentLogPort(bridge, state.workspaceId, state.currentSessionId);
  const onOpenLocalPage = useLocalPagePreview(state.currentSessionId, liveDispatch);
  const inputHistory = useInputHistory((transcript ?? emptyTranscript()).rows);
  const composeHandlers = useComposeHandlers(
    bridge,
    workspaceId,
    workspaces,
    dispatch,
    liveDispatch,
  );
  const { start: handleNew, ...external } = useExternalWorkflow({
    lastInput: lastExternalInputOf(live),
    bridge,
    state,
    workspaces,
    dispatch,
    dispatchLive,
    capabilities: live.capabilities,
    current,
    sessions,
    onNativeNew: handleNativeNew,
  });
  const navigation = useWorkspaceNavigation({
    library: library,
    pagePreview,
    onRetrieve: handleRetrieve,
    actions: actions,
    onStop: handleStop,
    current: current,
    state: { ...state, sessions },
    dispatch: dispatch,
    onNew: handleNew,
  });
  const fileColumn = useWorkspaceFileColumn(state, bridge, navigation);

  return (
    <McpSetupRequests port={mcp} enable={enableMcp}>
      <AppProviders
        scheme={state.scheme}
        typeSize={state.typeSize}
        wallpaper={wallpaper}
        surface={surface}
        bridge={bridge}
        workspaceService={workspaceService}
        avatars={agentAvatars}
        onOpenLocalPage={onOpenLocalPage}
      >
        <NativeWindowControls />
        {starting ? <StartupCurtain /> : null}
        <AppOnboarding
          externalEntry={external.externalEntry}
          onExternalAgent={external.chooseExternal}
          bridge={bridge}
          connected={live.connected}
          bootstrapped={live.bootstrapped}
          userName={live.userName}
          nameSkipped={live.nameSkipped}
          workspaces={workspaces}
          models={models}
          currentModelId={currentModelId}
          modelChannels={modelChannels}
          dispatchLive={dispatchLive}
        />
        <AppShell
          scheme={state.scheme}
          connected={live.connected}
          sidebarCollapsed={navigation.sidebarCollapsed}
          compactViewport={navigation.compactViewport}
          compactSidebarOpen={navigation.compactSidebarOpen}
          onDismissSidebar={() => navigation.setCompactSidebarOpen(false)}
          sidebar={
            <AppSidebar
              additionalNav={pluginNav}
              loading={!live.bootstrapped}
              state={navigation.sidebarState}
              dispatch={dispatch}
              workspaces={workspaces}
              onNew={handleNew}
              {...workspaceManagement}
              onSelectWorkspace={handleSelectWorkspace}
              onCreateWorkspace={handleCreateWorkspace}
              onToggleCollapsed={() => {
                if (navigation.compactViewport) {
                  navigation.setCompactSidebarOpen((open) => !open);
                  return;
                }
                dispatch({ type: 'sidebar', collapsed: !state.sidebarCollapsed });
              }}
              {...sidebarHandlers(actions, (sessions) => {
                dispatch({ type: 'sessions', sessions });
              })}
            />
          }
          overlays={
            <>
              {external.dialog}
              {state.overlay === 'settings' ? (
                <LazyAppSettings
                  externalAgents={external.port}
                  {...settingsPanelPropsOf({ ...state, sessions }, dispatch, {
                    diagnostics: diagnostics,
                    diagnosticsExtensions: <LazyAutomationDiagnostics bridge={bridge} />,
                    models: models,
                    modelChannels: modelChannels,
                    currentModelId: currentModelId,
                    lastError: live.lastError,
                    onModelAction: handleModelAction,
                    userName: live.userName,
                    onSaveName: handleSaveName,
                    keepAwake: live.keepAwake,
                    clientNotifications: live.clientNotifications,
                    onSaveKeepAwake: desktopPreferences.onSaveKeepAwake,
                    onSaveClientNotifications: desktopPreferences.onSaveClientNotifications,
                    onSaveComposerSendShortcut: composerShortcutSaver,
                    ...assistantSettingsOf(connectors, dispatch, handleSelectWorkspace),
                    // 设置那几格要的端口与名册当一个整体递过去，逐条列举会让这份
                    // 调用参数随着新增一格就长一行，而这个文件贴着 500 行上限。
                    ...settingsPorts,
                  })}
                />
              ) : null}
              <WorkspaceOverlays
                state={state}
                dispatch={dispatch}
                sessions={sessions}
                workspaces={workspaces}
                library={library}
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
          <ConversationWorkspace
            queuedItems={queue?.items ?? []}
            onAnswer={handleAnswer}
            sendShortcut={state.composerSendShortcut}
            composerPlacement={composerPlacement}
            userName={live.userName}
            current={current}
            transcript={transcript ?? emptyTranscript()}
            externalTasks={external.binding ? undefined : external.taskCards}
            externalTurnActions={external.turnActions}
            externalExecution={external.execution}
            {...historicalColumns}
            library={library}
            libraryOmitted={libraryOmitted}
            board={live.board}
            conversationService={conversationService}
            onRetrieve={handleRetrieve}
            onThumbnail={handleThumbnail}
            {...subagentLog}
            workTree={workTree}
            summon={summon}
            actions={actions}
            {...{ route: state.route, sessionId: state.currentSessionId }}
            view={navigation}
            workspaceFiles={fileColumn.files}
            onOpenWorkspaceFiles={fileColumn.open}
            onOpenLibrary={() => dispatch({ type: 'route', route: 'library' })}
            header={({ inspectorOpen, onToggleInspector }) => (
              <WorkspaceHeader
                connected={live.connected}
                current={current}
                port={connectors}
                navigation={{ state, dispatch, models }}
                onWorkspace={handleSelectWorkspace}
                {...{ inspectorOpen, onToggleInspector }}
              />
            )}
            composer={
              <AppComposerDock
                inputHistory={inputHistory}
                externalBinding={external.binding}
                recipients={external.recipients}
                externalTasks={external.binding ? external.taskCards : undefined}
                state={{
                  workspaceId: state.workspaceId,
                  currentSessionId: state.currentSessionId,
                  sandboxMode: state.sandboxMode,
                  pendingSkill: state.pendingSkill,
                  pendingPrompt: state.pendingPrompt,
                  composerSendShortcut: state.composerSendShortcut,
                  appShortcuts: { stopGeneration: state.appShortcuts.stopGeneration },
                }}
                dispatch={dispatch}
                placement={composerPlacement}
                workspaces={workspaces}
                library={library}
                models={models}
                currentModelId={currentModelId}
                current={current}
                lastError={live.lastError}
                onSend={handleSend}
                onStop={handleStop}
                onAnswer={handleAnswer}
                onSelectWorkspace={handleSelectWorkspace}
                onCreateWorkspace={handleCreateWorkspace}
                onSelectModel={handleSelectModel}
                onSaveComposerSendShortcut={composerShortcutSaver}
                onLoadContextUsage={contextUsage.onLoadContextUsage}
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
                teamPicker={teamPicker}
                summon={summon}
                queue={queue}
                workspaceFiles={workspaceFiles}
                /*
                 * **插件命令进输入框那一路。** 拦下命令的落点只有一个（提交那一下），
                 * 而这里是它唯一的入口——不接的话 `AppComposer` 的 `commands` 永远是缺省的
                 * 空数组，每一条插件命令都会被判成"未注册"然后原样发给模型，且不报错。
                 */
                commands={live.pluginCommands.commands}
              />
            }
            error={composerPlacement === 'hidden' ? <SubmitError message={live.lastError} /> : null}
            management={
              <WorkspaceRoutes
                onAddFilesToTask={libraryTaskHandler(bridge, workspaceId, dispatch, liveDispatch)}
                externalAgents={external.port}
                library={library}
                libraryOmitted={libraryOmitted}
                onRetrieve={handleRetrieve}
                actions={actions}
                workspaces={workspaces}
                onSelectWorkspace={handleSelectWorkspace}
                keepAwake={live.keepAwake}
                onSaveKeepAwake={desktopPreferences.onSaveKeepAwake}
                skills={live.skills}
                experts={live.experts}
                capabilities={live.capabilities}
                models={models}
                kernelPlugins={live.kernelPlugins}
                pluginCommands={live.pluginCommands}
                mcp={mcp}
                connectors={connectors}
                dispatch={dispatch}
                summon={summon}
                dormantSkills={dormantSkills}
                onSummonTask={summonTask}
                onSubmitCollaboration={collaborationTask}
                assets={assets}
                state={{ ...state, sessions }}
                bridge={bridge}
                {...composeHandlers}
              />
            }
          />
        </AppShell>
      </AppProviders>
    </McpSetupRequests>
  );
}
