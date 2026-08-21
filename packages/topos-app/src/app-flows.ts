import type { AppAction, AppState } from './app-state.js';
import type { HostBridge } from './host-bridge.js';
import {
  retrievePayloadOf,
  ensureWorkspace,
  modelListOf,
  selectTeam,
  startSession,
  submitTurn,
} from './host-commands.js';
import type { RetrievedPayload } from './AppLibrary.js';
import type { AssetKind } from './asset-commands.js';
import type { HostActions } from './host-actions.js';
import type { LiveAction } from './live-state.js';
import type { SubmitErrorProps } from './SubmitError.js';
import type { buildPayload } from './slash.js';

/**
 * 用户按下去之后要跑一串的那几件事：开一个会话、发一段话、存一份模型档案。
 *
 * 它们从 `App.tsx` 里搬出来（那份文件已到 500 行上限）——都是**不含 JSX 的编排**：
 * 一次动作 → 几次 RPC → 几个 action。放在组件文件里只会让那份文件继续长，
 * 而它们本来就与"长什么样"无关。
 */
export async function createLiveSession(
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
    // 带上码：`session.create` 同样会撞 `SESSION_LOCKED`（`host.ts` 的
    // `adoptIfOnDisk`），不带的话那条路上用户拿不到接管入口。
    dispatchLive({ type: 'error', message: messageOf(error), code: codeOf(error) });
  }
}

export async function sendLive(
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
  // **在 try 外面**：catch 要说得出这次失败属于哪条会话，而那正是它的入参之一。
  let sessionId = state.currentSessionId;
  try {
    const workspace = await ensureWorkspace(
      bridge,
      payload.workspaceId || state.workspaceId,
      workspaces,
    );
    dispatch({ type: 'workspace', workspaceId: workspace.id });
    if (sessionId === null) {
      const session = await startSession(bridge, workspace.id);
      dispatchLive({ type: 'put-session', session });
      dispatch({ type: 'begin', sessionId: session.sessionId, workspaceId: workspace.id });
      sessionId = session.sessionId;
    }
    /*
     * 连**本次点名的模型档案**一起记下：撞上占用之后的那次重发得用同一个，
     * 否则用户在下拉里挑的是 X，接管重发跑的却是全局默认档案，而界面还显示 X。
     */
    dispatchLive({
      type: 'local-user',
      sessionId,
      text: payload.text,
      /*
       * **提交那一瞬的本机时钟。**
       *
       * 这不是"拿此刻顶替一个缺失的时刻"——用户此刻就坐在这里按下了发送，这一刻
       * 就是本机唯一说得出、也确实为真的那个事实。禁止的是另一件事：给**帧**盖上
       * 此刻（重连补发旧帧时，几天前的消息会集体挪到今天）。这条动作只在真的提交时
       * 走一次，重放走的是完全另一条路（`applyFrameWith`），那条路一个时刻都不编。
       */
      at: Date.now(),
      ...(payload.modelProfileId === undefined ? {} : { modelProfileId: payload.modelProfileId }),
    });
    dispatch({ type: 'route', route: 'transcript' });
    await submitTurn(bridge, sessionId, payload.text, payload.sandboxMode, payload.modelProfileId);
  } catch (error) {
    dispatchLive({
      type: 'error',
      message: messageOf(error),
      code: codeOf(error),
      ...(sessionId === null ? {} : { sessionId }),
    });
  }
}

export async function saveModel(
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
    dispatchLive({ type: 'error', message: messageOf(error), code: codeOf(error) });
  }
}

/**
 * 「强制接管」按钮那组入参，绑好当前上下文。
 *
 * 抽出来是因为 `App.tsx` 已到 500 行上限，而这本来就是编排：把界面手里的几样
 * 东西凑成一次动作，与"长什么样"无关。
 */
export function submitErrorOf(parts: {
  readonly live: {
    lastError: string;
    lastErrorCode: string;
    lastErrorSessionId: string;
    lastUserText: string;
    lastUserModelProfileId: string;
  };
  readonly bridge: HostBridge | undefined;
  readonly sessionId: string | null;
  readonly sandboxMode: string;
  readonly dispatchLive: (action: LiveAction) => void;
}): SubmitErrorProps {
  /*
   * **别把上一条会话的失败挂到这一条上。**
   *
   * 三个字段都是全局的，切换会话不清它们。而这里把当前 `sessionId` 与陈旧的
   * `lastUserText` 绑成一次动作：点下去会对一条从没被锁过的会话强抢锁，
   * 并把上一条会话的话发进去。与会话无关的失败（连不上宿主）照常显示。
   */
  const belongsHere =
    parts.live.lastErrorSessionId === '' || parts.live.lastErrorSessionId === parts.sessionId;
  if (!belongsHere) {
    return { message: '' };
  }
  return {
    message: parts.live.lastError,
    code: parts.live.lastErrorCode,
    onDismiss: () => {
      parts.dispatchLive({ type: 'error', message: '' });
    },
    onTakeover: () => {
      void takeoverAndResend(
        parts.bridge,
        parts.sessionId,
        parts.live.lastUserText,
        parts.sandboxMode,
        parts.dispatchLive,
        parts.live.lastUserModelProfileId === '' ? undefined : parts.live.lastUserModelProfileId,
      );
    },
  };
}

/**
 * 强制接管一条被别端握着的会话，**然后把刚才那句重发**。
 *
 * 不重发的话用户得自己再打一遍——而他刚打过，那句话还在他脑子里，界面上却没了。
 * 接管本身是一次有代价的决定（两个写者可能写同一份日志），所以它由用户点出来；
 * 但点完之后该发生的事应当一次做完。
 */
export async function takeoverAndResend(
  bridge: HostBridge | undefined,
  sessionId: string | null,
  text: string,
  sandboxMode: string,
  dispatchLive: (action: LiveAction) => void,
  /** 原来那次点名的模型档案。**不带上它，重发会悄悄换成全局默认那一个。** */
  modelProfileId?: string | undefined,
): Promise<void> {
  if (bridge === undefined || sessionId === null) {
    return;
  }
  try {
    await bridge.call('session.takeover', { sessionId });
    // 先把那条提示收掉：接管成功之后它已经不成立了，留着是在说一句假话。
    dispatchLive({ type: 'error', message: '' });
    await submitTurn(bridge, sessionId, text, sandboxMode, modelProfileId);
  } catch (error) {
    dispatchLive({ type: 'error', message: messageOf(error), code: codeOf(error), sessionId });
  }
}

/**
 * 宿主给的**机器可读码**（`control.ts` 的 `failure` 把它放进 `data.code`）。
 *
 * 界面靠它决定摆不摆「强制接管」那个按钮。不靠匹配中文——文案改一次，
 * 用户撞上会话被占用时唯一的出路就悄悄没了。
 */
export function codeOf(error: unknown): string | undefined {
  const data = (error as { data?: unknown })?.data;
  if (typeof data !== 'object' || data === null) {
    return undefined;
  }
  const code = (data as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 把一次 fire-and-forget 的失败摆到界面上。**给 `void f().catch(reportTo(dispatch))` 用。**
 *
 * 写成一个共用的钩子而不是每处抄一遍那五行：抄的代价不是啰嗦，是**漏抄不会报错**。
 * 引导页上的建工作区就漏了一处，而那一步不能跳过——失败之后用户看到的是"点了没反应"，
 * 没有第二条路可走，控制台里只剩一条没人看的 unhandled rejection。
 */
export function reportTo(dispatch: (action: LiveAction) => void): (error: unknown) => void {
  return (error: unknown) => {
    dispatch({ type: 'error', message: messageOf(error), code: codeOf(error) });
  };
}

/**
 * 连接器页那组回调：**给了能力才给入口**。
 *
 * 抽出来不只是省行数——`{...(actions === undefined ? {} : {…})}` 这个模式在
 * `Shell` 里重复一次就多一层嵌套，而它们表达的是同一句话："没有这个能力，
 * 那个按钮就不该出现"。
 */
export function connectorHandlers(actions: HostActions | undefined) {
  if (actions === undefined) {
    return {};
  }
  return {
    onReadAsset: actions.readAsset,
    onWriteAsset: (kind: AssetKind, name: string, body: string) => {
      void actions.writeAsset(kind, name, body);
    },
    onReadTeam: actions.readTeam,
    onApproveKernelPlugin: (id: string, digest: string) => {
      void actions.approveKernelPlugin(id, digest);
    },
    onSetCapabilityEnabled: (id: string, enabled: boolean) => {
      void actions.setCapabilityEnabled(id, enabled);
    },
    // **不包一层 `void`**：安装面板要等这个 promise，失败时还要拿到宿主那句原话。
    onInstallSkill: actions.installSkill,
  };
}

/** 资料库那组回调，同上。 */
export function libraryHandlers(actions: HostActions | undefined) {
  if (actions === undefined) {
    return {};
  }
  return {
    onExplain: actions.explainArtifact,
    onReveal: actions.revealArtifact,
    onKindChange: (kind: string) => {
      void actions.searchArtifacts(kind);
    },
  };
}

/** 侧栏那组回调，同上。 */
export function sidebarHandlers(actions: HostActions | undefined) {
  return actions === undefined
    ? {}
    : {
        onArchiveSession: (sessionId: string) => {
          void actions.archiveSession(sessionId);
        },
      };
}

/**
 * 取回一件产物的内容。
 *
 * 调用方注入的那份优先（用例注入的就是它）；没有 bridge 时给 `undefined` 而不是
 * 抛错——那只表示"这会儿取不了"，不是一次故障。
 */
export async function retrieveArtifact(
  bridge: HostBridge | undefined,
  id: string,
  injected: ((id: string) => Promise<RetrievedPayload | undefined>) | undefined,
): Promise<RetrievedPayload | undefined> {
  if (injected !== undefined) {
    return injected(id);
  }
  if (bridge === undefined) {
    return undefined;
  }
  return retrievePayloadOf(await bridge.call('library.retrieve', { id }));
}

export function composerPlacementOf(
  route: AppState['route'],
): 'launchpad' | 'transcript' | 'hidden' {
  if (route === 'launchpad') {
    return 'launchpad';
  }
  if (route === 'transcript') {
    return 'transcript';
  }
  return 'hidden';
}

/**
 * 顶栏中间那格：只有真正在一段对话里才有标题可写。其它页（资料库、插件）
 * 写一句空的"对话"是噪声。
 */
export function topbarThreadOf(
  route: AppState['route'],
  // `exactOptionalPropertyTypes` 下可选属性要**显式**带上 `undefined`，
  // 否则 `UiSession`（它的 `preview` 是 `string | undefined`）传不进来，
  // 而这条只在 `tsc -p tsconfig.build.json` 里才炸——`vite build` 走不到。
  session: { readonly sessionId: string; readonly preview?: string | undefined } | undefined,
): { threadId: string; threadTitle: string } | Record<string, never> {
  if (route !== 'transcript' || session === undefined) {
    return {};
  }
  const title = (session.preview ?? '').trim();
  return {
    threadId: session.sessionId,
    threadTitle: title === '' ? session.sessionId : title,
  };
}

export function answerOk(result: unknown): boolean {
  if (typeof result !== 'object' || result === null) {
    return false;
  }
  return (result as { ok?: unknown }).ok === true;
}

/**
 * `+` 号里团队那一档的两个口子。**没有宿主就一个都不给**——摆一个点了没反应的入口
 * 比不摆更糟（与 `onUpload` 同一条规矩）。
 *
 * **没有会话不等于不能选。** 新开一个对话时 `currentSessionId` 还是空的（会话要到
 * 第一次发送才建出来），而"这次我想带谁"恰恰是那一刻要决定的事。因此这时先记在
 * 本地，等会话真的建出来再落——落不下去的话，用户选了团队而运行时一切照旧，
 * 且没有任何一处报错。
 *
 * 抽出来是因为 `exactOptionalPropertyTypes` 下"有条件地给一组可选属性"写在 JSX 里
 * 会变成一大坨三元，而那一坨没有任何地方测得到。
 */
export function teamPickerProps(input: {
  readonly bridge: HostBridge | undefined;
  readonly workspaceId: string;
  readonly sessionId: string | null;
  readonly refresh: (
    bridge: HostBridge,
    workspaceId: string,
    sessionId: string | null,
  ) => Promise<void>;
  /** 宿主报的"当下带谁"。有会话时选中即刻更新它。 */
  readonly setHostTeam: (name: string | null) => void;
  /** 会话还没建出来时把选择记在这儿，由 `flushPendingTeam` 落盘。 */
  readonly setPendingTeam: (name: string | null | undefined) => void;
  readonly onError: (error: unknown) => void;
}): {
  onOpenTeams?: () => void;
  onPickTeam?: (name: string | null) => void;
} {
  const { bridge, sessionId } = input;
  if (bridge === undefined) {
    return {};
  }
  return {
    onOpenTeams: () => {
      void input.refresh(bridge, input.workspaceId, sessionId).catch(input.onError);
    },
    onPickTeam: (name) => {
      if (sessionId === null) {
        // 没有会话可落：记下来，等它建出来（`flushPendingTeam`）。
        input.setPendingTeam(name);
        return;
      }
      // 先落本地再发 RPC：发不出去时下一次打开会重新取，覆盖回真相。
      input.setHostTeam(name);
      void selectTeam(bridge, { sessionId, workspaceId: input.workspaceId, name }).catch(
        input.onError,
      );
    },
  };
}

/**
 * 把「会话建出来之前选的那个团队」落到刚建出来的会话上。
 *
 * 判据是 `chosen !== undefined`：`null` 是一个**真的选择**（显式不带团队，要压过
 * 环境变量里那个初始值），只有 `undefined` 才是"没选过"。
 */
export async function flushPendingTeam(input: {
  readonly bridge: HostBridge | undefined;
  readonly workspaceId: string;
  readonly sessionId: string | null;
  readonly chosen: string | null | undefined;
}): Promise<void> {
  const { bridge, sessionId, chosen } = input;
  if (bridge === undefined || sessionId === null || chosen === undefined) {
    return;
  }
  await selectTeam(bridge, { sessionId, workspaceId: input.workspaceId, name: chosen });
}
