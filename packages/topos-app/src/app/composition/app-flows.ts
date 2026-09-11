import { codeOf, messageOf } from '@/shared/lib/report-error.js';
import type { SummonRef } from '@topos/core/protocol';
import { saveThinkingChoice } from '@/platform/browser/session-thinking.js';

import { type AppAction, type AppState } from '@/app/composition/app-state.js';
import { notifyArchived } from '@/features/archived/index.js';
import { loadCapabilities } from '@/features/capabilities/data/index.js';
import { startSession, submitTurn } from '@/features/conversation/data/index.js';
import type { SubmitErrorProps } from '@/features/conversation/index.js';
import { type UiSession } from '@/features/conversation/model/index.js';
import { retrievePayloadOf, thumbnailPayloadOf } from '@/features/library/data/index.js';
import type { ArtifactThumbnail } from '@/platform/host/contracts/artifact-listings.js';
import type { RetrievedPayload } from '@/features/library/index.js';
import { modelListOf } from '@/features/models/data/index.js';
import { type AssetKind } from '@/features/skill-catalog/model/index.js';
import { ensureWorkspace } from '@/features/workspaces/data/index.js';
import type { HostBridge } from '../../platform/host/host-bridge.js';
import type { buildPayload } from '../../shared/lib/slash.js';
import type { HostActions } from './host-actions.js';
import type { LiveAction } from './live-state.js';

/**
 * 用户按下去之后要跑一串的那几件事：开一个会话、发一段话、存一份模型档案。
 *
 * 它们从 `App.tsx` 里搬出来（那份文件已到 500 行上限）——都是**不含 JSX 的编排**：
 * 一次动作 → 几次 RPC → 几个 action。放在组件文件里只会让那份文件继续长，
 * 而它们本来就与"长什么样"无关。
 */
/**
 * 建一条新会话（侧栏那个「新建任务」）。
 *
 * **回报新会话的标识**，`null` 表示这一次没建成。调用方靠它决定下一步——召唤那条路
 * 必须知道"该把这一位落到哪一条上"，而只看 `state.currentSessionId` 的话，建失败时
 * 那次召唤会静静地落到**上一条会话**上：用户在 A 里点了召唤 B，A 的历史被另一个
 * 人格接管，且没有任何一处报错。
 */
export async function createLiveSession(
  bridge: HostBridge | undefined,
  workspaceId: string,
  workspaces: readonly { id: string; name: string }[],
  dispatch: (action: AppAction) => void,
  dispatchLive: (action: LiveAction) => void,
  engine?: { agent: string; project: string },
): Promise<string | null> {
  dispatch({ type: 'route', route: 'launchpad' });
  if (bridge === undefined) {
    return null;
  }
  try {
    const workspace = await ensureWorkspace(bridge, workspaceId, workspaces);
    const session = await startSession(bridge, workspace.id, engine);
    dispatchLive({ type: 'put-session', session });
    dispatchLive({
      type: 'hydrate',
      workspaces: workspaces.some((item) => item.id === workspace.id)
        ? workspaces
        : [...workspaces, workspace],
    });
    dispatch({ type: 'begin', sessionId: session.sessionId, workspaceId: workspace.id });
    return session.sessionId;
  } catch (error) {
    // 带上码：`session.create` 同样会撞 `SESSION_LOCKED`（`host.ts` 的
    // `adoptIfOnDisk`），不带的话那条路上用户拿不到接管入口。
    dispatchLive({ type: 'error', message: messageOf(error), code: codeOf(error) });
    return null;
  }
}

/**
 * **召唤一位专家 ＝ 开一个新任务、把他召到那一个上、并把开场白带进输入框。**
 *
 * 三件事按这个顺序，而顺序本身是裁决：
 *
 *  1. **先建会话**。召唤是挂在会话上的（`session-team.ts`），落在当前那一条上的后果
 *     是用户在 A 会话里召唤 B，A 的历史被另一个人格接管——他要的是"从这一位开始一件
 *     新的事"，不是"把刚才那段话改由另一个人继续说"。
 *  2. **没建成就不召唤**（`sessionId === null` 直接收手）。建失败时 `state` 里那条
 *     当前会话一个字没变，硬发下去就正是第 1 条要防的形态，而失败原因已经由
 *     `createLiveSession` 说出去了。
 *  3. **召唤发在新会话建出来之后**：`select` 这一步走的是调用方给的那个口子
 *     （`use-summon` 的 `onSummon`），它按 `state.currentSessionId` 落盘，而那一格
 *     此刻已经是新的那条。
 *
 * 开场白**空串就不填**——`quickPrompts` 真的有一个都没写的包（实测），那时任务照建，
 * 只是不带话；不建的话用户点了召唤什么都没发生，他分不清是包没写还是召唤坏了。
 */
export async function summonInNewTask(input: {
  readonly bridge: HostBridge | undefined;
  readonly workspaceId: string;
  readonly workspaces: readonly { id: string; name: string }[];
  readonly ref: SummonRef;
  readonly prompt: string;
  readonly dispatch: (action: AppAction) => void;
  readonly dispatchLive: (action: LiveAction) => void;
  readonly onSummon: (ref: SummonRef) => void;
}): Promise<void> {
  const sessionId = await createLiveSession(
    input.bridge,
    input.workspaceId,
    input.workspaces,
    input.dispatch,
    input.dispatchLive,
  );
  if (sessionId === null) {
    return;
  }
  input.onSummon(input.ref);
  if (input.prompt !== '') {
    input.dispatch({ type: 'compose-prompt', text: input.prompt });
  }
}

/**
 * 目录页那条「召唤」通栏的口子。
 *
 * **没有召唤能力（`onSummon` 缺席，即没连上宿主）就不给这个口子**——那条通栏因此
 * 根本不摆，而不是摆一个点了什么都不发生的按钮。
 *
 * 抽出来是行数逼出来的，但这一层本来就该在 `App.tsx` 之外：它是「点了之后依次发生
 * 什么」这条流程的一部分，与本文件里另外几条同类。
 */
export function summonTaskHandlerOf(input: {
  readonly bridge: HostBridge | undefined;
  readonly workspaceId: string;
  readonly workspaces: readonly { id: string; name: string }[];
  readonly dispatch: (action: AppAction) => void;
  readonly dispatchLive: (action: LiveAction) => void;
  readonly onSummon: ((ref: SummonRef) => void) | undefined;
}): ((ref: SummonRef, prompt: string) => void) | undefined {
  const onSummon = input.onSummon;
  if (onSummon === undefined) {
    return undefined;
  }
  return (ref, prompt) => {
    void summonInNewTask({ ...input, ref, prompt, onSummon });
  };
}

/**
 * **没连上后台服务时的那一句**，两个调用点共用一份（这里的发送、`App.tsx` 的新建
 * 工作空间）。各写一遍必然漂移，而漂移的现象只是"同一件事在两处有两种说法"，
 * 没有任何一处会报错。
 *
 * 三段齐（`rules/user-facing-copy.md`）：发生了什么（`consequence`）、为什么
 * （未连接）、下一步（看工作栏那个提示，它在界面上真的存在）。
 *
 * **第三段指的必须是工作栏此刻真会出现的那几个字。** 从前这里写「恢复为「已连接」
 * 后重试」，而工作栏改成「连上了就不吭声，断了才说话」之后（`AppWorkbar.tsx`），
 * 「已连接」那一格整个撤掉了——照着这句话的人会盯着顶栏等一个**永远不会出现**的
 * 字样。断开时工作栏挂的是「未连接」，所以判据改成那一格消失。
 */
export function offlineMessageOf(consequence: string): string {
  return (
    `尚未连接到后台服务，${consequence}。` +
    '应用会自动重连，请留意工作栏的「未连接」提示，该提示消失后重试。'
  );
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
    dispatchLive({ type: 'error', message: offlineMessageOf('本次内容未发送') });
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
      saveThinkingChoice(
        workspace.id,
        session.sessionId,
        payload.modelProfileId ?? '',
        payload.thinkingValue,
      );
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
      externalProject: payload.externalProject,
      sessionId,
      text: payload.text,
      /*
       * **这里从前带一个 `at`**（提交那一瞬的本机时钟）。用户气泡不再由这条动作画进
       * 转录之后它无处可落，已随字段一并删掉——理由与去向见 `live-state.ts` 上那一档
       * 的说明。
       */
      ...(payload.modelProfileId === undefined ? {} : { modelProfileId: payload.modelProfileId }),
      ...(payload.thinkingValue === undefined ? {} : { thinkingValue: payload.thinkingValue }),
    });
    dispatch({ type: 'route', route: 'transcript' });
    await submitTurn(
      bridge,
      sessionId,
      payload.text,
      payload.sandboxMode,
      payload.modelProfileId,
      payload.thinkingValue,
      payload.externalProject,
    );
  } catch (error) {
    dispatchLive({
      type: 'error',
      message: messageOf(error),
      code: codeOf(error),
      ...(sessionId === null ? {} : { sessionId }),
    });
    /*
     * **把那句话放回输入框。**
     *
     * 提交不再往对话流里画（排队中的句子不该出现在那儿），而输入框在 `onSend` 之后就
     * 清空了——于是这条路上那句话**哪儿都不在**：宿主既没发队列快照也没发用户轮次帧，
     * 转录里没有那一行。会话锁被占那一档还有 `lastUserText` 撑着的接管重发，模型档案
     * 被删、工作区被移走那几档没有。
     *
     * `keepRoute` 是必须的：这条动作缺省会落起始页（它原本唯一的来源是「召唤一位
     * 专家」），而用户此刻正看着这条对话。
     */
    dispatch({ type: 'compose-prompt', text: payload.text, keepRoute: true });
  }
}

/**
 * 保存一个模型档案。
 *
 * **保存不等于"以后都用它"。** 这里从前在 `upsert` 之后无条件 `model.select`，而
 * `model.select` 改的是**全局默认**——于是给插件配一个模型（生图要 `gpt-image-1`
 * 那种另一个端点的模型）会顺手把对话切过去，而用户根本没点过"用这个"。
 *
 * 输入框旁边那个下拉为**同一个病**搬过一次家（`session-model-submit.test.ts`：
 * 「此前它调的是 `model.select`——那是改全局默认，他开着的另一个会话会在下一轮悄悄
 * 换掉模型，而那边界面上显示的还是原来那个」）。这是它漏掉的第二处。
 *
 * **只留一种会设默认的情形**：这台机器上还一个当前模型都没有。那不是"替用户做决定"，
 * 是引导——没有默认就一句话都发不出去。判据取自宿主回的 `currentId`，不是本地状态：
 * 本地那份可能还没灌过。
 */
export async function runModelAction(
  bridge: HostBridge,
  method: string,
  params: Record<string, unknown>,
  dispatchLive: (action: LiveAction) => void,
): Promise<unknown> {
  let result: unknown;
  try {
    result = await bridge.call(method, params);
  } catch (error) {
    if (!modelDialogHandles(method, error)) {
      dispatchLive({ type: 'error', message: messageOf(error), code: codeOf(error) });
    }
    throw error;
  }
  if (method === 'model.catalog.list') {
    return result;
  }
  try {
    const listed = modelListOf(await bridge.call('model.list'));
    const capabilities = await loadCapabilities(bridge);
    dispatchLive({
      type: 'hydrate',
      models: listed.models,
      modelChannels: listed.channels,
      currentModelId: listed.currentModelId,
      capabilities,
    });
    dispatchLive({ type: 'error', message: '' });
  } catch (error) {
    /*
     * 写操作已经成功，刷新失败不能反过来伪装成保存失败，否则用户重试会制造重复配置。
     * 弹窗按成功关闭，全局错误明确指出只是最新状态尚未取回。
     */
    dispatchLive({
      type: 'error',
      message: `更改已保存，但未能刷新模型状态：${messageOf(error)}。请重新打开设置后再试。`,
      code: codeOf(error),
    });
  }
  return result;
}

function modelDialogHandles(method: string, error: unknown): boolean {
  return (
    method === 'model.catalog.list' ||
    (method === 'model.profile.update' && codeOf(error) === 'MODEL_REFERENCES_INCOMPATIBLE')
  );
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
    lastUserThinkingValue?: string | undefined;
    lastUserExternalProject?: string | undefined;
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
        parts.live.lastUserThinkingValue,
        parts.live.lastUserExternalProject,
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
  thinkingValue?: string | undefined,
  externalProject?: string | undefined,
): Promise<void> {
  if (bridge === undefined || sessionId === null) {
    return;
  }
  try {
    await bridge.call('session.takeover', { sessionId });
    // 先把那条提示收掉：接管成功之后它已经不成立了，留着是在说一句假话。
    dispatchLive({ type: 'error', message: '' });
    await submitTurn(
      bridge,
      sessionId,
      text,
      sandboxMode,
      modelProfileId,
      thinkingValue,
      externalProject,
    );
  } catch (error) {
    dispatchLive({ type: 'error', message: messageOf(error), code: codeOf(error), sessionId });
  }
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
    /*
     * **不包一层 `void`**（与 `onInstallSkill` 同一条）：插件页要等这个 promise，
     * 还要拿宿主对这一次停用的结论（`restartRequired`）去决定卡片上说哪句话。
     */
    onRevokeKernelPlugin: actions.revokeKernelPlugin,
    onRemoveKernelPlugin: actions.removeKernelPlugin,
    onRemoveAsset: actions.removeAsset,
    onRemoveSummon: actions.removeSummon,
    onSetCapabilityEnabled: (id: string, enabled: boolean) => {
      void actions.setCapabilityEnabled(id, enabled);
    },
    /*
     * 给一块能力指派模型。**它与上面那条是两件事**：那条答"许不许用"，这条答
     * "用哪个模型"，两件都能让工具从模型手里消失，而卡片上分别说得出是哪一个。
     */
    onSetCapabilityModel: (id: string, key: string, profileId: string | null) =>
      actions.setCapabilityModel(id, key, profileId),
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
    onDelete: actions.deleteArtifactFile,
    onKindChange: (kind: string) => {
      void actions.searchArtifacts(kind);
    },
  };
}

/** 侧栏那组回调，同上。 */
export function sidebarHandlers(
  actions: HostActions | undefined,
  onSessions?: (sessions: readonly UiSession[]) => void,
) {
  return actions === undefined
    ? {}
    : {
        onArchiveSession: (sessionId: string) => {
          void actions.archiveSession(sessionId).then((sessions) => {
            if (sessions === undefined) {
              // 失败已经由 `archiveSession` 说出口了，这里不再叠一条提示。
              return;
            }
            onSessions?.(sessions);
            /*
             * **归档成功才提示。** 提示里点名去处（入口只有设置里那一格，藏得深）
             * 并给一次撤销——归档的误触几乎都发生在按下去的几秒之内。
             */
            notifyArchived(() => {
              void actions.unarchiveSession(sessionId).then((restored) => {
                if (restored !== undefined) {
                  onSessions?.(restored);
                }
              });
            });
          });
        },
        onRevealWorkspace: (workspaceId: string) => {
          void actions.revealWorkspace(workspaceId);
        },
      };
}

/**
 * 输入框那一路的「打开工作区文件夹」，与上面的侧栏那一路是同一个动作。
 *
 * 回的是**一组 props**（与 `sidebarHandlers` / `libraryHandlers` 同一形态）而不是
 * 一个可能为空的回调：没连上宿主时这一格必须**整个缺席**，而不是带着一个 `undefined`
 * 传下去——那既过不了 `exactOptionalPropertyTypes`，也会让"不给即不画按钮"这条约定
 * 在每个调用点各判一次。
 *
 * **失败由 `createHostActions` 那一层说出口**（目录被挪走、平台没有文件管理器都是
 * 用户能据以行动的信息），这里只负责不把一个 promise 悬在半空。
 */
export function workspaceRevealProps(actions: HostActions | undefined): {
  onRevealWorkspace?: (workspaceId: string) => void;
} {
  if (actions === undefined) {
    return {};
  }
  return {
    onRevealWorkspace: (workspaceId: string) => {
      void actions.revealWorkspace(workspaceId);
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
  /**
   * 这件产物在哪个工作区。**不给就落到当前选中的那个**——宿主在分派任何库方法之前
   * 就按它取工作区（`library-control.ts`），所以命令面板搜到别处的文件时必须带上，
   * 否则拿当前工作区去查那个 id，只会答"查不到"。
   */
  workspaceId?: string | undefined,
): Promise<RetrievedPayload | undefined> {
  if (injected !== undefined) {
    return injected(id);
  }
  if (bridge === undefined) {
    return undefined;
  }
  const params = workspaceId === undefined ? { id } : { id, workspaceId };
  return retrievePayloadOf(await bridge.call('library.retrieve', params));
}

/**
 * 新到的一帧要不要把画面跟过去。
 *
 * **从 `AppWorkspace` 里搬出来的判据**，两条各挡一次实测复现的劫持：流式输出期间
 * 用户点进别的页面时不许被拽回对话页（`route-not-hijacked.test.tsx`），而"刚发完
 * 一句话、画面转到对话里"要保留——后者只跟**当前这一条**，否则用户点新建回到起始页时，
 * 上一条还在输出的会话每来一帧都把他拽回去。
 */
export function shouldFollowSession(
  route: AppState['route'],
  currentSessionId: string | null,
  sessionId: string,
): boolean {
  return currentSessionId === null || (route === 'launchpad' && currentSessionId === sessionId);
}

/**
 * 取一件产物的缩略图。**与取原件是两条路**：这一条回几十 KB，那一条回整份原件。
 *
 * 没有 bridge 时答"这套装配没接"，界面据此退回内嵌文件行——那不是故障，
 * 而是同一条纪律的又一处落点（`preview.seam`：缺省一个都不接，不接是明确的降级）。
 */
export async function retrieveThumbnail(
  bridge: HostBridge | undefined,
  id: string,
  workspaceId?: string | undefined,
): Promise<ArtifactThumbnail> {
  if (bridge === undefined) {
    return { state: 'none' };
  }
  const params = workspaceId === undefined ? { id } : { id, workspaceId };
  return thumbnailPayloadOf(await bridge.call('library.thumbnail', params));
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
 * 工作栏中间那格：只有真正在一段对话里才有标题可写。其它页（资料库、插件）
 * 写一句空的"对话"是噪声。
 */
export function workbarThreadOf(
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
