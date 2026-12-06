import { applyLiveError, type LiveErrorAction } from './live-error-state.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';
import {
  applyFrameWith,
  applyQueueEnvelope,
  applySessionMaterializationFrame,
  emptyTranscript,
  withoutRequest,
  type FoldBatch,
  type RequestOutcomeEntry,
  type RequestOutcomeStatus,
  type UiSession,
} from '@/features/conversation/model/index.js';
import { appendRun, emptyLedger } from '@/features/diagnostics/model/index.js';
import { liveFilesOf, withLiveFiles, type FileEntry } from '@/features/file-sources/index.js';
import { type ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';
import { type PendingRequest } from '@/platform/host/contracts/pending-request.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { decodeServerFrame, parseServerFrame, type ServerFrame } from '@topos/core/protocol';
import {
  applyHistorySnapshot,
  rememberUserPreview,
  type HistorySnapshotAction,
} from './live-history-state.js';
import { hydratedSessions, olderStatus, withRequestOutcomesKept } from './live-session-details.js';

import {
  NO_PLUGIN_COMMANDS,
  failedReadAfter,
  type PluginCommandListing,
} from '@/features/capabilities/model/index.js';
import type { AgentEnvelope } from '../../platform/host/contracts/client-envelope.js';
import type { LiveState } from './live-state-types.js';

/*
 * 线上信封的形状与那一关逐字段重建住在 `client-envelope.ts`：这个文件顶在有效行上限上，
 * 而"协议长什么样"与"收到之后状态变成什么样"本来就是两件事。**转出去而不是各留一份**——
 * 现有的引用方（`host-bridge.ts` 等）照旧从这里拿，协议那一侧多一档时只改一个文件。
 */

export type { LiveState } from './live-state-types.js';
export type LiveAction =
  | HistorySnapshotAction
  | { readonly type: 'connected'; readonly connected: boolean }
  | {
      readonly type: 'workspace-name';
      readonly id: string;
      readonly name: string;
      readonly expected: string;
    }
  | LiveErrorAction
  | {
      readonly type: 'hydrate';
      readonly userName?: string | undefined;
      readonly nameSkipped?: boolean | undefined;
      readonly keepAwake?: boolean | undefined;
      readonly clientNotifications?: boolean | undefined;
      /** 首轮拉取走完时置一次。**只置不清**——断线重连不该让引导页重新闪一遍。 */
      readonly bootstrapped?: true | undefined;
      readonly openedWorkspaceId?: string | undefined;
      readonly sessions?: readonly UiSession[];
      readonly sessionsWorkspaceId?: string | undefined;
      readonly workspaces?: readonly ListedWorkspace[];
      readonly models?: readonly ListedModel[];
      readonly modelChannels?: readonly ListedModelChannel[];
      readonly currentModelId?: string | null;
      readonly files?: readonly FileEntry[];
      readonly filesOmitted?: number;
      readonly experts?: readonly ListedAsset[];
      readonly capabilities?: readonly CapabilityRow[];
      readonly pluginCatalog?: readonly PluginCatalogRow[];
      readonly pluginCommands?: PluginCommandListing;
      /** 只送 `ok` 或 `failed`；`failed` 在此前成功过时由 reducer 记成 `stale`。 */
      readonly pluginCommandsRead?: 'ok' | 'failed';
    }
  | { readonly type: 'envelope'; readonly envelope: AgentEnvelope }
  | { readonly type: 'put-session'; readonly session: UiSession }
  | {
      readonly type: 'answered';
      readonly sessionId: string;
      readonly requestId: string;
      readonly status?: RequestOutcomeStatus;
      /** 用户答出来的那句话。**带了才把落点写成对象**，否则维持裸状态串。 */
      readonly value?: string;
      /** 选的是哪一项。只有选择题有。 */
      readonly choiceId?: string;
      /** 多选时选中的全部项。 */
      readonly choiceIds?: readonly string[];
      /** 外部工具在当前工作区内的持续授权范围。 */
      readonly approvalScope?: 'workspace';
      readonly candidateId?: string;
    }
  | {
      readonly type: 'local-user';
      readonly annotations?:
        Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined;
      readonly sessionId: string;
      readonly text: string;
      /*
       * **这里从前有一个 `at`**：提交那一瞬的本机时钟，随本地乐观行进转录、画在用户
       * 气泡下面。那一行撤掉之后它没有了落点（用户气泡现在由宿主的帧折出来，而协议
       * 没有合法字段能带这个时刻——见 `topos-session-queue` 的已知口子），留着就是一个
       * 谁也不读的字段。
       */
      /** 本次点名的模型档案。接管之后的重发要用同一个。 */
      readonly modelProfileId?: string | undefined;
      readonly modelSelection?:
        import('@topos/ui/features/models/model/model-selection.js').ModelSelection | undefined;
      readonly inputId?: string | undefined;
      readonly thinkingValue?: string | undefined;
      /** 本次交给引擎时的权限档。接管之后的重发要用同一档。 */
      readonly permission?: import('@/shared/lib/slash.js').EnginePermissionChoice | undefined;
    };

/** 当前会话存在时，把一次本机链接点击变成既有的网页预览信封。 */
export function localPagePreviewOf(
  sessionId: string | null,
  dispatch: (action: LiveAction) => void,
): ((url: string) => void) | undefined {
  if (sessionId === null) {
    return undefined;
  }
  return (url) => dispatch({ type: 'envelope', envelope: { type: 'preview', sessionId, url } });
}

export function emptyLive(): LiveState {
  return {
    keepAwake: false,
    clientNotifications: true,
    sessions: [],
    queues: {},
    queueRestoring: {},
    transcripts: {},
    readySessions: new Set(),
    materializationPendingSessions: new Set(),
    runs: emptyLedger(),
    workspaces: [],
    models: [],
    modelChannels: [],
    currentModelId: null,
    files: [],
    filesOmitted: 0,
    pagePreview: null,
    experts: [],
    catalogRevision: 0,
    pluginCommands: NO_PLUGIN_COMMANDS,
    pluginCommandsRead: 'pending',
    capabilities: [],
    pluginCatalog: [],
    openedWorkspaceId: null,
    userName: '',
    nameSkipped: false,
    bootstrapped: false,
    connected: false,
    lastErrorCode: '',
    lastErrorPluginIds: [],
    lastErrorSource: 'action',
    lastErrorSessionId: '',
    lastUserText: '',
    lastUserModelProfileId: '',
    lastError: '',
  };
}

/**
 * 只覆盖**这次带了值**的那些键。
 *
 * `undefined` 的语义是"这一问没问"，不是"把它清空"——一次只拉了会话列表的
 * `hydrate` 不该顺手把未查询的数据抹掉。
 *
 * 写成循环而不是十二个 `...(x === undefined ? {} : { x })`：每多一个字段就多一个
 * 三元、多一分圈复杂度，而它们表达的是同一件事。加到第十二个时 `reduceLive`
 * 撞上了复杂度上限。
 */
function patched(state: LiveState, action: Record<string, unknown>): LiveState {
  const next: Record<string, unknown> = { ...state };
  for (const [key, value] of Object.entries(action)) {
    // `type` 是动作的标签，不是状态的字段。
    if (key !== 'type' && key !== 'sessionsWorkspaceId' && value !== undefined) {
      next[key] = value;
    }
  }
  return next as unknown as LiveState;
}

export function reduceLive(state: LiveState, action: LiveAction): LiveState {
  return action.type === 'history-snapshot'
    ? applyHistorySnapshot(state, action, applyEnvelope)
    : reduceOrdinaryLive(state, action);
}
function reduceOrdinaryLive(
  state: LiveState,
  action: Exclude<LiveAction, HistorySnapshotAction>,
): LiveState {
  if (action.type === 'connected') {
    const clearConnectionError = action.connected && state.lastErrorSource === 'connection';
    return {
      ...state,
      connected: action.connected,
      readySessions: action.connected ? state.readySessions : new Set(),
      sessions: action.connected
        ? state.sessions
        : state.sessions.map((session) => ({ ...session, statusRevision: undefined })),
      lastError: clearConnectionError ? '' : state.lastError,
      lastErrorCode: clearConnectionError ? '' : state.lastErrorCode,
      lastErrorSource: clearConnectionError ? 'action' : state.lastErrorSource,
    };
  }
  if (action.type === 'error') {
    return applyLiveError(state, action);
  }
  if (action.type === 'workspace-name') {
    return {
      ...state,
      workspaces: state.workspaces.map((workspace) =>
        workspace.id === action.id && workspace.name === action.expected
          ? { ...workspace, name: action.name }
          : workspace,
      ),
    };
  }
  if (action.type === 'hydrate') {
    const hydrated =
      action.pluginCommandsRead === 'failed'
        ? {
            ...patched(state, action),
            pluginCommandsRead: failedReadAfter(state.pluginCommandsRead),
          }
        : patched(state, action);
    const next = withoutRepeatedPluginCleanupHint(hydrated, action.capabilities);
    if (action.sessions === undefined) {
      return next;
    }
    return {
      ...next,
      sessions: hydratedSessions(state.sessions, next.sessions, action.sessionsWorkspaceId),
    };
  }
  if (action.type === 'put-session') {
    return upsertSession(state, action.session);
  }
  if (action.type === 'local-user') {
    return {
      ...rememberUserPreview(state, action.sessionId, action.text),
      lastUserText: action.text,
      lastUserModelProfileId: action.modelProfileId ?? '',
      lastUserModelSelection: action.modelSelection,
      lastUserInputId: action.inputId,
      lastUserThinkingValue: action.thinkingValue,
      lastUserSessionId: action.sessionId,
      lastUserAnnotations: action.annotations,
      lastUserPermission: action.permission,
    };
  }
  if (action.type === 'answered') {
    const outcome = outcomeEntryOf(action);
    return {
      ...state,
      sessions: state.sessions.map((session) =>
        session.sessionId === action.sessionId
          ? {
              ...session,
              pendingRequests: withoutRequest(session.pendingRequests, action.requestId),
              requestOutcomes: { ...session.requestOutcomes, [action.requestId]: outcome },
            }
          : session,
      ),
    };
  }
  return applyEnvelope(state, action.envelope);
}

/**
 * 把一次出队压成落点。
 *
 * **没有答案值就还写裸状态串**：形状不变的那一半就真的不变，既有会话状态与
 * 用例里的字面量不必跟着改。
 */
function outcomeEntryOf(action: Extract<LiveAction, { type: 'answered' }>): RequestOutcomeEntry {
  const status = action.status ?? 'answered';
  if (
    action.value === undefined &&
    action.choiceId === undefined &&
    action.choiceIds === undefined &&
    action.approvalScope === undefined &&
    action.candidateId === undefined
  ) {
    return status;
  }
  return {
    status,
    ...(action.value === undefined ? {} : { value: action.value }),
    ...(action.choiceId === undefined ? {} : { choiceId: action.choiceId }),
    ...(action.choiceIds === undefined ? {} : { choiceIds: action.choiceIds }),
    ...(action.approvalScope === undefined ? {} : { approvalScope: action.approvalScope }),
    ...(action.candidateId === undefined ? {} : { candidateId: action.candidateId }),
  };
}

/** 目录刷新后已有相同恢复步骤时，撤下操作区中的旧提示。 */
function withoutRepeatedPluginCleanupHint(
  state: LiveState,
  capabilities: LiveState['capabilities'] | undefined,
): LiveState {
  if (
    state.lastErrorCode !== 'PLUGIN_CLEANUP_PENDING' ||
    state.lastError === '' ||
    !capabilities?.some(
      (row) =>
        state.lastErrorPluginIds.includes(row.packageName) &&
        row.needsConfig?.endsWith(state.lastError),
    )
  ) {
    return state;
  }
  return {
    ...state,
    lastError: '',
    lastErrorCode: '',
    lastErrorPluginIds: [],
    lastErrorSessionId: '',
  };
}

export function upsertSession(state: LiveState, session: UiSession): LiveState {
  const prior = state.sessions.find((item) => item.sessionId === session.sessionId);
  const without = state.sessions.filter((item) => item.sessionId !== session.sessionId);
  const kept = withRequestOutcomesKept(prior, session);
  const transcripts =
    state.transcripts[session.sessionId] === undefined
      ? { ...state.transcripts, [session.sessionId]: emptyTranscript() }
      : state.transcripts;
  return { ...state, sessions: [...without, kept], transcripts };
}

function runOutcomeOf(
  envelope: Extract<AgentEnvelope, { type: 'status' }>,
): UiSession['runOutcome'] {
  if (envelope.stopped === true) {
    return 'stopped';
  }
  if (envelope.phase === 'error' || (envelope.phase === 'idle' && envelope.reason)) {
    return 'failed';
  }
  return undefined;
}

export function applyEnvelope(state: LiveState, envelope: AgentEnvelope): LiveState {
  if (envelope.type === 'task.history.changed') {
    return state;
  }
  if (envelope.type === 'preview') {
    return {
      ...state,
      pagePreview: {
        sessionId: envelope.sessionId,
        url: envelope.url,
        opened: (state.pagePreview?.opened ?? 0) + 1,
      },
    };
  }
  if (envelope.type === 'queue') {
    return applyQueueEnvelope(
      state,
      envelope.sessionId,
      envelope.items,
      envelope.restoring === true,
    );
  }
  if (envelope.type === 'session') {
    /*
     * **别的工作区的会话不进这份列表。**
     *
     * 这条信封是广播的（要显示的正是没人打开过的那条），而任务列表这一侧**从来
     * 不按工作区过滤**——它一直靠宿主 `session.list` 按工作区收口。少了这道守卫，
     * 那条收口当初修的病会原样回来：同一屏任务列表里混进属于别处的会话，点进去
     * 是另一个工作区的对话正文。
     *
     * 用户级后台作业最容易撞上：每条自带自己的工作区，触发时
     * 宿主不会去改"此刻打开的是哪个工作区"。
     *
     * 还没打开任何工作区时（`null`）不挡：那时列表本来就是宿主给什么显示什么。
     */
    if (
      state.openedWorkspaceId !== null &&
      envelope.session.workspaceId !== state.openedWorkspaceId
    ) {
      return state;
    }
    /*
     * **已经在列表里的那条一个字都不动。**
     *
     * 界面手里那份可能已经攒了标题、未决的提问与整段转录，而这条信封给的是一份裸的
     * 会话——它只声称"有这么一条会话"，从不声称自己更新。会撞上的是次序：这条广播
     * 与一次 `session.list` 应答谁先到没有任何东西保证，重连、切工作区都会重列一遍。
     */
    if (state.sessions.some((one) => one.sessionId === envelope.session.sessionId)) {
      return state;
    }
    return upsertSession(state, {
      ...envelope.session,
      // 相位随后由它自己那条 `status` 说；标题要等第一句话进转录才有。
      pendingRequests: [],
    });
  }
  if (envelope.type === 'status') {
    const readySessions =
      envelope.pending === undefined || state.readySessions.has(envelope.sessionId)
        ? state.readySessions
        : new Set([...state.readySessions, envelope.sessionId]);
    const ended = envelope.phase === 'idle' || envelope.phase === 'error';
    const pendingOnly =
      envelope.pending !== undefined &&
      envelope.reason === undefined &&
      envelope.stopped === undefined &&
      envelope.failedUserFrameId === undefined;
    return {
      ...state,
      readySessions,
      sessions: state.sessions.map((session) =>
        session.sessionId === envelope.sessionId &&
        !olderStatus(envelope.statusRevision, session.statusRevision)
          ? {
              ...session,
              phase: envelope.phase,
              steerable: envelope.steerable,
              statusRevision: envelope.statusRevision ?? session.statusRevision,
              ...(pendingOnly && envelope.phase === session.phase
                ? {}
                : {
                    runOutcome: runOutcomeOf(envelope),
                    failedUserFrameId: envelope.failedUserFrameId,
                    failedInputText: envelope.failedInputText,
                  }),
              // 运行已经结束，提问槽在宿主那边也没人接了：留着作答卡只会让用户
              // 点关闭、选选项、打字全无反应。转录里的 RequestCard 仍在，那是记录。
              ...(ended ? { pendingRequests: [] } : {}),
              /*
               * **宿主报了名单就以名单为准**，压过上面那手按相位的清空，也压过帧攒出
               * 来的那份。
               *
               * **今天这两者产不出冲突**，这一条如实写在这里：运行收场时
               * `requests.dropSession()` 排在 `emitStatus(idle)` 之前（`run-driver.ts`
               * 的 finally），所以"相位已经 ended、槽却还停着"这个组合发不出来。
               *
               * 那么顺序表达的是什么？**优先级**：名单是宿主查出来的事实（`RequestHub`
               * 里还挂着几个槽），相位只是一个推断（"收场了应该就没人接了"）。哪天那条
               * 收场时序变了——它只要有人调换两行就变——赢的应当是事实那一侧。
               */
              ...(envelope.pending === undefined ? {} : { pendingRequests: envelope.pending }),
            }
          : session,
      ),
    };
  }
  /*
   * **外观变更不进这份状态。** 它由 `useAppearanceSync` 单独接（那边要发 RPC 重读
   * 配置），这里只需要不把它当帧去解——不挡的话它会一路走到 `serverFrameOf`，
   * 而那正是"一次协议增补让整页白屏"的经典形状。
   */
  if (envelope.type === 'desktop') {
    return state;
  }
  if (envelope.type === 'catalog') {
    return { ...state, catalogRevision: state.catalogRevision + 1 };
  }
  /*
   * **一批帧一次折完，只落一份新状态。**
   *
   * 折叠规则一个字不另写：这里 reduce 的正是逐帧那条路上同一个 `applyOneFrame`。
   * 变的只是**外面有几次状态更新**——React 那一侧一条信封重画一次，而逐帧发意味着
   * 几百次重画，用户看到的就是一段"正在重演"的历史（`history-batch.test.ts`）。
   *
   * **`replay` 一路带下去，不在这里推断**：这一档有两个生产者（读盘投影打标记、
   * `attach` 补发内存帧不打），把整档当成"历史"会让还等着人答的请求帧被丢掉。
   */
  if (envelope.type === 'frames') {
    // 一批一份去重集合，批内只抄一次（理由在 `FoldBatch` 上）。
    const batch: FoldBatch = {};
    return envelope.frames.reduce<LiveState>(
      (next, frame) =>
        applyOneFrame(next, envelope.sessionId, frame, envelope.replay === true, batch),
      envelope.replay === true ? beforeHistorySnapshot(state, envelope.sessionId) : state,
    );
  }
  return applyOneFrame(state, envelope.sessionId, envelope.frame, envelope.replay === true);
}

/** 冷回放是权威历史前缀；清除旧投影后由后续内存补发接上实时后缀。 */
function beforeHistorySnapshot(state: LiveState, sessionId: string): LiveState {
  const materializationPendingSessions = new Set(state.materializationPendingSessions);
  materializationPendingSessions.delete(sessionId);
  return {
    ...state,
    transcripts: { ...state.transcripts, [sessionId]: emptyTranscript() },
    runs: { ...state.runs, [sessionId]: [] },
    materializationPendingSessions,
  };
}

/** 折一帧。`replay` 说的是"这是历史，不是刚发生的事"（判据见下面那两处）。 */
function applyOneFrame(
  state: LiveState,
  sessionId: string,
  raw: unknown,
  replay: boolean,
  batch?: FoldBatch,
): LiveState {
  const frame = serverFrameOf(raw);
  if (frame === undefined) {
    return state;
  }
  const current = state.transcripts[sessionId] ?? emptyTranscript();
  /*
   * **回放这件事要一路带到投影里。** 历史会话的帧是宿主现投影出来的
   * （`history-replay.ts`），帧头的 `ts` 是此刻、收场那一帧的 `wallMs` 写死 0。
   * 不告诉投影层这一点，昨天那段对话下面会写着「0 毫秒」，而屏幕上毫无破绽。
   */
  const nextTranscript = applyFrameWith(current, frame, {
    replay,
    ...(batch === undefined ? {} : { batch }),
  });
  const materializationPendingSessions = applySessionMaterializationFrame(
    state.materializationPendingSessions,
    sessionId,
    frame,
  );
  /*
   * **工作区从会话上取，不用"此刻打开的是哪个"。**
   *
   * 后者在切工作区、后台任务收场那一刻会指向别处，而这条产物属于**发布它的那条会话**。
   * 取错一个的形态比取不到更坏：它会安静地把文件归到另一个工作区名下。
   */
  const frameWorkspaceId = state.sessions.find(
    (session) => session.sessionId === sessionId,
  )?.workspaceId;
  /*
   * **回放的请求帧不进未决队列。**
   *
   * 点开一条历史会话时 attach 会把内存里的 request 帧再喂一遍。那不是一次还活着
   * 的提问：宿主的应答槽早就按取消兑现了（`RequestHub.dropSession`），入队只会
   * 钉一张关不掉也答不进去的卡。转录里的 `RequestCard` 仍在——那是记录。
   *
   * 判据用宿主给的 `replay`，不用会话相位：**新建会话的相位也是 `idle`**，
   * 按相位猜的那一版把第一个审批请求整个丢掉了。
   */
  const pending: PendingRequest | undefined =
    frame.kind === 'request' && !replay ? { id: frame.id, request: frame.request } : undefined;
  return {
    ...state,
    transcripts: { ...state.transcripts, [sessionId]: nextTranscript },
    materializationPendingSessions,
    files: withLiveFiles(state.files, liveFilesOf(frame, sessionId, frameWorkspaceId, Date.now())),
    /*
     * **台账在这里喂**，与转录同一帧。分两处收帧的话，两份记录迟早对不上，
     * 而对不上的形态是诊断页里有一次运行、转录里没有（或者反过来）。
     */
    runs: appendRun(state.runs, sessionId, frame),
    // 绝大多数帧不带请求：那时清单一条都没变，别让它换身份（侧栏与通知都按它记忆）。
    sessions:
      pending === undefined
        ? state.sessions
        : state.sessions.map((session) => mergeRequest(session, sessionId, pending)),
  };
}

/**
 * 提交那一下：**只记住这一句，不往对话流里画**。
 *
 * ## 这里从前会加一行用户气泡
 *
 * 那一行是本地乐观的（标识 `local-<n>`），而真正的用户轮次由宿主发帧过来
 * （`rowIdOf(runId,'replay-user',seq)`）——两套标识、两种形状、中间没有任何去重。
 *
 * 会话队列这一轮把它撤了：排队中的句子还没执行，不该出现在对话流里；而客户端在提交
 * 那一刻**判不出**这一句会不会排队（宿主的回执要等整条 run 装配完成）。
 * 两条路因此统一交给宿主说——排了就发队列快照，跑了就发用户轮次帧，两者都在
 * `dispatchInput` 的头两个 `await` 之后就发得出来。用户气泡收敛到帧这一个来源。
 *
 * ## 留下的两样
 *
 * `preview` 是侧栏那行的兜底标题（`session-title.ts` 找不到用户行才退它）——撤掉的话，
 * 一条刚发出去、还没轮到执行的会话在侧栏上会写着「新建任务」。
 *
 * `lastError` 清空照旧：用户重新发了一句，上一次的失败提示不该赖在屏幕上。
 */

function mergeRequest(
  session: UiSession,
  sessionId: string,
  pending: PendingRequest | undefined,
): UiSession {
  if (session.sessionId !== sessionId || pending === undefined) {
    return session;
  }
  if (session.pendingRequests.some((item) => item.id === pending.id)) {
    return { ...session, phase: 'needs-input' };
  }
  return {
    ...session,
    phase: 'needs-input',
    pendingRequests: [...session.pendingRequests, pending],
  };
}

/**
 * 解一帧。**解不出来要说出来**。
 *
 * 协议冻结的裁决是"主版本拒收"，而拒收在界面上此前表现成**什么都不发生**：
 * 用户看到的是一条不动的对话，机器上没有任何线索。控制台留一行是这里唯一
 * 能做的事（这一层没有事件出口，也不该为此新造一个）。
 *
 * 对象走 `parseServerFrame`，不再 `JSON.stringify` 再解析一遍——那是 delta
 * 热路径上白烧的一次序列化，而 `@topos/core/protocol` 本来就有对象那一版。
 */
function serverFrameOf(raw: unknown): ServerFrame | undefined {
  const decoded = typeof raw === 'string' ? decodeServerFrame(raw) : parseServerFrame(raw);
  if (decoded.ok) {
    return decoded.frame;
  }
  // eslint-disable-next-line no-console
  console.warn('[topos] 收到一帧解不出来的数据，已丢弃：', decoded.error);
  return undefined;
}
