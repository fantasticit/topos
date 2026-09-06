import { ConfigProvider } from 'antd';
import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';

import { AppShell } from './AppShell.js';
import { useTeamPicker } from './use-team-picker.js';
import { useSummon } from './use-summon.js';
import { useSessionQueue } from './use-session-queue.js';
import { useWorkspaceFiles } from './use-workspace-files.js';
import { useDormantSkills } from './use-dormant-skills.js';
import { titledSessions } from './session-title.js';
import { useHostActions } from './use-host-actions.js';
import {
  answerOk,
  reportTo,
  composerPlacementOf,
  createLiveSession,
  offlineMessageOf,
  runModelAction,
  sendLive,
  submitErrorOf,
  retrieveArtifact,
  summonTaskHandlerOf,
} from './app-flows.js';
import { Onboarding } from './Onboarding.js';
import { StartupCurtain } from './StartupCurtain.js';
import { useStartupCurtain } from './use-delayed-flag.js';
import { useSessionNotifications } from './use-notify.js';
import { missingSteps } from './onboarding-steps.js';
import { useAutomation } from './use-automation.js';
import { applyAppearance } from './appearance.js';
import { antdTheme } from './antd-theme.js';
import './antd-button.css';
import './antd-modal.css';
import { NATIVE_SKIN, skinColorsForScheme, surfaceFromSkin } from './skin.js';
import { surfaceOf } from './theme.js';
import { useAppearanceSync } from './use-appearance-sync.js';
import { useWindowChrome } from './use-window-chrome.js';
import { NativeWindowControls } from './WindowControls.js';
import { reduceApp, initialState, type AppState, type LaunchpadAsset } from './app-state.js';
import {
  assetsOf,
  createWorkspace,
  loadWorkspaceScope,
  interruptTurn,
  rememberComposerSendShortcut,
  rememberDesktopPreference,
  rememberName,
} from './host-commands.js';
import { AgentAvatarProvider } from './AgentAvatar.js';
import { contextUsageLoader } from './context-usage.js';
import { subagentLogPortOf } from './subagent-log.js';
import { avatarsByAgentOf } from './summon-catalog.js';
import type { HostBridge } from './host-bridge.js';
import {
  emptyLive,
  reduceLive,
  type LibraryRow,
  type ListedModel,
  type ListedWorkspace,
  type LiveAction,
} from './live-state.js';
import { answeredPartsOf, headRequest } from './pending-request.js';
import { buildPayload } from './slash.js';
import { emptyTranscript, type TranscriptState } from './transcript-model.js';
import type { WorkTrees } from './work-tree.js';
import type { WorkItemView } from '@topos/core/protocol';
import { useHostRuntime } from './use-host.js';
import { useSessionAttach } from './use-session-attach.js';
import { useSessionLibrary } from './use-session-library.js';
import { useDiagnostics } from './use-observability.js';
import { useMemory } from './use-memory.js';
import { useMcp } from './use-mcp.js';
import { useTeamBoardRefresh } from './use-team-board.js';
import type { ComposerSendShortcut } from './composer-shortcut.js';
import { usePointerModality } from './use-pointer-modality.js';
import { useHistoryRuns } from './use-history-durations.js';
import { canControlDesktopSystem, setKeepAwake } from './desktop-system.js';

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

function desktopPreferencePortsOf(
  bridge: HostBridge | undefined,
  dispatch: (action: LiveAction) => void,
): {
  readonly onSaveKeepAwake?: (enabled: boolean) => Promise<void>;
  readonly onSaveClientNotifications?: (enabled: boolean) => Promise<void>;
} {
  if (bridge === undefined) {
    return {};
  }
  const save = (kind: 'background' | 'client-notifications') => async (enabled: boolean) => {
    await rememberDesktopPreference(bridge, kind, enabled);
    dispatch(
      kind === 'background'
        ? { type: 'hydrate', keepAwake: enabled }
        : { type: 'hydrate', clientNotifications: enabled },
    );
  };
  return {
    onSaveKeepAwake: save('background'),
    onSaveClientNotifications: save('client-notifications'),
  };
}

/**
 * 等多久才画那张启动过渡页。
 *
 * **200 毫秒**是"人开始觉得没反应"的量级：短于它的等待，画出来只是一次没来由的跳动；
 * 长于它的，界面在那儿而数据是空的，看起来就是卡住了。这个数写在这里而不是散在调用点，
 * 是因为它是一条产品判断，不是某一次渲染的参数。
 */
const STARTUP_CURTAIN_DELAY_MS = 200;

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

/**
 * 当前会话那棵工作项树。**与 `transcript` 同一个键空间、同一条取法**——两份记录分两处
 * 取的话迟早对不上，而对不上的形态是活动面板说「三项在跑」、转录里一项都没有。
 *
 * 没有这条会话就是空树：那时活动面板退化成只有转录那一半（见 `ShellProps.workTree`）。
 */
function workTreeOf(trees: WorkTrees, sessionId: string | null): readonly WorkItemView[] {
  return sessionId === null ? [] : (trees[sessionId] ?? []);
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
  const [state, dispatch] = useReducer(reduceApp, props.initial ?? initialState());
  const [live, dispatchLive] = useReducer(reduceLive, emptyLive());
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
      const following =
        currentRef.current === null ||
        (routeRef.current === 'launchpad' && currentRef.current === sessionId);
      if (following) {
        dispatch({ type: 'select-session', sessionId });
      }
    }
  }, []);
  const bridge = useHostRuntime(props.bridge, liveDispatch);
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
  useSessionAttach(bridge, state.currentSessionId);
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
      : surfaceFromSkin(skinColorsForScheme(state.skin, state.scheme), state.scheme);
  const sessions = titledSessions(
    live.connected ? live.sessions : state.sessions,
    live.transcripts,
  );
  /*
   * **窗口在后台时把要紧的事告诉用户。** 一次运行停在 `needs-input` 等批准，而用户
   * 切走了——他不知道，运行就停在那儿。什么时候该弹在 `notify-policy.ts`，
   * 怎么发在 `notify.ts`；这里只负责让它看得见会话状态。
   */
  useSessionNotifications(sessions, live.clientNotifications);
  useEffect(() => {
    if (!live.bootstrapped || !canControlDesktopSystem(window)) {
      return;
    }
    void setKeepAwake(window, live.keepAwake).catch(reportTo(dispatchLive));
  }, [live.bootstrapped, live.keepAwake]);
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
  const workspaces = live.connected ? live.workspaces : (props.workspaces ?? []);
  const models = live.connected ? live.models : (props.models ?? []);
  const modelChannels = live.connected ? live.modelChannels : [];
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
   * 用户放进这个工作区的那些文件（`uploads/`）——`@` 候选的第二类。
   *
   * **与 `library` 分开取**：那一份是产物（模型的产出，按会话过滤），这一份是用户
   * 给模型的输入，两者的生命周期、来路与过滤规则都不一样。合成一份的后果就是这次
   * 修的缺陷：用户放进去的文件挑不到，且屏幕上没有一处说得出为什么。
   *
   * **它不进开场那一轮拉取**（`loadWorkspaceScope`）：文件是在文件管理器里放的，
   * 拉一次就存着等于把缺陷保留一半。改成打开选择器时现问（`use-workspace-files.ts`）。
   */
  const workspaceFiles = useWorkspaceFiles(bridge, workspaceId);
  /*
   * 统计、自检、inspect 三件事。**与 `actions` 分开**：那一份要求已经打开了一个
   * 工作区，而这三样跨全部工作区，一个都没打开时它们照样答得出话——而那正是最
   * 需要自检的时候（见 `use-observability.ts`）。
   */
  const diagnostics = useDiagnostics(bridge, workspaceId, live.runs);
  // 长期记忆与诊断一样由设置页按需读取；用户级在没选工作区时仍然可见。
  const memory = useMemory(bridge, workspaceId);
  const mcp = useMcp(bridge, live.capabilities);
  /*
   * 「定时任务」那一屏。**只在用户真的打开它时才去问宿主**：`automation.list` 在任务
   * 文档被手工改坏时会抛错，而那时用户可能正在对话页——一个与他此刻做的事毫无关系的
   * 失败跳到脸上，是最糟的那种打扰。开场那一轮拉取因此也不含它。
   */
  const automation = useAutomation(
    bridge,
    state.route,
    live.automation,
    dispatchLive,
    live.capabilities,
  );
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
          currentModelId,
        })
      : [];
  return (
    <ConfigProvider
      theme={antdTheme(state.scheme, state.typeSize, wallpaper, surface)}
      button={{ autoInsertSpace: false }}
    >
      {/*
       * **头像的加载器包在这里，只此一处。** 它是这棵树里唯一走 context 的东西，
       * 理由整段写在 `AgentAvatar.tsx` 上：头像出现的地方全是叶子（目录卡、转录行、
       * 活动面板的行、输入框下那枚芯片），而喂着它们的四五层容器与"取一张图"毫无关系。
       * 不接（用例、还没连上宿主的那一刻）即一律画兜底图标，与"这个包没有头像"同一条降级。
       */}
      <AgentAvatarProvider bridge={bridge} avatars={agentAvatars}>
        <NativeWindowControls />
        {starting ? <StartupCurtain /> : null}
        {onboarding.length === 0 ? null : (
          <Onboarding
            displayName={live.userName}
            nameSkipped={live.nameSkipped}
            workspaces={workspaces}
            models={models}
            currentModelId={currentModelId}
            modelChannels={modelChannels}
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
            onModelAction={(method, params) => {
              if (bridge !== undefined) {
                return runModelAction(bridge, method, params, dispatchLive);
              }
              return Promise.reject(new Error('后台服务未连接，无法修改模型配置。'));
            }}
          />
        )}
        <AppShell
          state={{ ...state, sessions }}
          dispatch={dispatch}
          assets={assets}
          userName={live.userName}
          keepAwake={live.keepAwake}
          clientNotifications={live.clientNotifications}
          transcript={transcript ?? emptyTranscript()}
          historicalDurations={historicalRuns.map((run) => run.durationMs)}
          historicalFinishedAts={historicalRuns.map((run) => run.finishedAt)}
          historicalRunIds={historicalRuns.map((run) => run.runId)}
          workTree={workTree}
          liveConnected={live.connected}
          workspaces={workspaces}
          models={models}
          modelChannels={modelChannels}
          currentModelId={currentModelId}
          onSelectModel={(profileId) => {
            if (bridge === undefined) {
              dispatchLive({ type: 'hydrate', currentModelId: profileId });
              return;
            }
            /* 宿主是默认值的事实来源；拒绝时保留原选择，不能先画成一个实际未保存的状态。 */
            void bridge
              .call('model.select', { profileId })
              .then(() => {
                dispatchLive({ type: 'hydrate', currentModelId: profileId });
              })
              .catch(reportTo(dispatchLive));
          }}
          library={library}
          skills={live.skills}
          experts={live.experts}
          capabilities={live.capabilities}
          kernelPlugins={live.kernelPlugins}
          pluginCommands={live.pluginCommands}
          automation={automation}
          teams={live.teams}
          board={live.board}
          teamPicker={teamPicker}
          summon={summon}
          queue={queue}
          workspaceFiles={workspaceFiles}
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
          onModelAction={(method, params) => {
            if (bridge === undefined) {
              return Promise.reject(new Error('后台服务未连接，无法修改模型配置。'));
            }
            return runModelAction(bridge, method, params, dispatchLive);
          }}
          onSaveName={(displayName) => {
            if (bridge !== undefined) {
              void rememberName(bridge, displayName, dispatchLive).catch(reportTo(dispatchLive));
            }
          }}
          {...desktopPreferences}
          onSaveComposerSendShortcut={composerShortcutSaver}
          {...contextUsage}
          {...subagentLogPortOf(bridge, state.workspaceId, state.currentSessionId)}
          onRetrieve={(id) => retrieveArtifact(bridge, id, props.onRetrieve)}
          {...(actions === undefined ? {} : { actions })}
          mcp={mcp}
          {...(diagnostics === undefined ? {} : { diagnostics })}
          {...(memory === undefined ? {} : { memory })}
        />
      </AgentAvatarProvider>
    </ConfigProvider>
  );
}
