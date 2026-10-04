import { answerRequestWithStatus } from './request-status.js';
import { createPluginPlatform } from './plugin-platform.js';
import { withPluginSessionPresentation } from './plugin-session-presentation.js';
import { stopPluginRunPreparations } from './plugin-run-preparation.js';
import { submitHostInput, type SubmitInputArgs } from './input-idempotency.js';
import { createHostWorkspace } from './workspace-creation.js';
import { listHostSessions } from './session-list.js';
import { closeExternalRuntime } from './external-agent-runtime.js';
import { finishHostDisposal } from './host-disposal.js';
import { disposeUploads } from './upload-stream.js';
import { configureExternalSession, withSessionEngine } from './external-agent-session.js';
import type { ExternalSessionSelection } from '@topos/plugin-external-agent';
import type { ProcessSupervisor } from '@topos/plugin-node-api';
import { routeExternalUserInput } from './external-conversation.js';
import { externalQueueOf, refreshExternalQueue } from './external-agent-queue.js';
import { randomUUID } from 'node:crypto';

import {
  listSessionIds,
  openSessionLog,
  openWorkspaceContext,
  type ModelTransport,
  type ProcessContext,
  type WorkspaceContext,
} from '@topos/core';
import { createServerJournal, type ServerFrame, type ServerJournal } from '@topos/core/protocol';
import { searchUserArtifacts, type ArtifactQuery } from '@topos/plugin-artifact';

import { dropPromptCaches, rememberUserName } from './user-prompt.js';
/*
 * 打开一个工作区时带上的那份提示词目录 = 宿主自己那几个 + 此刻已经装起来的插件贡献的。
 *
 * **它是同步的、且刻意不触发插件装配**（整段理由写在那个函数上）：在这里 await 一轮
 * 装配，等于把授信确认顶到一个还没有人可问的时刻，而那一问要走客户端此刻正在等的
 * 同一条通道。于是"装配之前就打开的工作区带不上后装插件的目录"是一个**明知的降级**，
 * 由 `kernelPluginPromptDeferralsOf` 说出去，不假装它生效了。
 */
import { workspacePromptDirs } from './kernel-plugins.js';
import {
  broadcastEnvelope,
  deliverEnvelope,
  deliverScopedEnvelope,
  statusEnvelope,
} from './envelope.js';
import { createRequestHub, type RequestAnswer } from './request-hub.js';
import { searchAllLibraries } from './library-rpc.js';
import { replayHistoricalPrefix } from './history-replay.js';
import {
  readDesktopConfig,
  writeDesktopConfig,
  type DesktopAppearance,
  type DesktopConfig,
} from './desktop-config.js';
import { readUserPets, type StoredDesktopPet } from '@topos/plugin-desktop-pet';
import {
  createPluginBackgroundServices,
  type PluginBackgroundServices,
} from './plugin-background-services.js';
import { createSessionPools, dropSessionPools, type BackgroundPool } from './session-pools.js';
import { createRunBudget, createSubprocessBudget } from './budget.js';
import { failWorkspace, HostError } from './errors.js';
import {
  listModelsFor,
  selectModelFor,
  transportPartsFor,
  upsertModelFor,
  type LegacyHostModelProfile,
} from './model-doc.js';
import { defaultDriver } from './run-driver.js';
import { reserveAuditedRun } from './run-dispatch.js';
import {
  cancelQueuedInput,
  drainAfterRun,
  pumpQueuedSessions,
  publicQueueItems,
} from './run-queue.js';
import { wireHostServices } from './host-wiring.js';
import { HeldLocks } from './held-locks.js';
import { readLock } from './session-lock.js';
import { clearSessionArchived, markSessionArchived } from './archived-sessions.js';
import { createSessionTable, USER_STOP_REASON } from './session-table.js';
import { createSessionAdopter } from './session-adoption-queue.js';
import { attachFrames, hasAttachedViewer, userTurnFrame } from './session-frames.js';
import {
  DEFAULT_MAX_CONCURRENT_RUNS,
  DEFAULT_MAX_SUBPROCESSES,
  DEFAULT_USER_ID,
  type AgentEnvelope,
  type HostSession,
  type ModelProfile,
  type RunDriver,
  type QueuedInput,
  type SessionPhase,
} from './types.js';
import { restoreSandboxRoot } from './sandbox-root.js';
import { createWriteLockMap } from './write-lock.js';
import { createHostProcessContext } from './host-process.js';
import {
  hideWorkspaceListing,
  listVisibleSessions,
  listVisibleWorkspaces,
  rememberVisibleWorkspace,
  renameWorkspaceListing,
} from './workspace-registry.js';
import { createHostSecurity, type HostSecurity } from './host-security.js';
import { capabilityBlocksOf } from './host-capabilities.js';
import {
  closeHostPluginDataScopes,
  closeHostPluginSessionScope,
  openHostPluginSessionScope,
  openHostPluginWorkspaceScope,
} from './plugin-data-scopes.js';
import { createHostPresentationRecovery } from './presentation-recovery.js';

/*
 * `HostOptions` 搬到了 `host-options.ts`（本文件已到有效行上限）。**从这里转出一次**：
 * 几个宿主入口都从 `host.js` 取它，改 import 路径与这次改动无关。
 */
export type { HostOptions } from './host-options.js';
import type { HostOptions } from './host-options.js';

/*
 * 可选能力的开关与判定搬到了 `host-capabilities.ts`（本文件已到有效行上限）。
 * **从这里转出一次**：`run-driver.ts` 与几个用例都从 `host.js` 取它们，
 * 改 import 路径与这次改动无关，白白扩大 diff。
 */
export * from './host-capabilities.js';

export type FrameListener = (envelope: AgentEnvelope) => void;

/*
 * 宿主与 driver 之间那份协议**住在 `types.ts`**（本文件已到 `max-lines` 上限）。
 * 从这里原样转出一次：既有的 `from './host.js'` 一个字都不用改。
 */
export type { RunDriver, RunSubmit } from './types.js';

export class ToposHost {
  readonly processSupervisor: ProcessSupervisor | undefined;
  readonly userId: string;
  readonly process: ProcessContext;
  readonly sessions = createSessionTable();
  readonly requests = createRequestHub();
  readonly writeLocks = createWriteLockMap();
  readonly runBudget: ReturnType<typeof createRunBudget>;
  readonly subprocessBudget: ReturnType<typeof createSubprocessBudget>;
  readonly pid: number;
  selectedWorkspaceId: string | null = null;
  private readonly workspaces = new Map<string, WorkspaceContext>();
  private readonly journals = new Map<string, ServerJournal>();
  private readonly listeners = new Set<FrameListener>();
  private readonly attached = new Map<FrameListener, Set<string>>();
  private readonly presentationRecovery = createHostPresentationRecovery(this);
  private readonly adoptIfOnDisk = createSessionAdopter((sessionId, force) =>
    this.adoptIfOnDiskOnce(sessionId, force),
  );
  /**
   * 挂在**会话**这一层的两个池子：在飞成员名册与长驻进程注册表。
   *
   * **按会话，不按运行**：两者都是会话作用域的东西，此前成员接的是团长那一次运行的
   * 中止信号，于是团长一收场（`run-driver.ts` 的 finally 每轮都 `run.dispose()`）
   * 在飞的成员当场被杀——用户实测原话是「主会话会主动停止，导致派出去的成员全部
   * 被杀了，team 实际运行不起来」。长驻进程挂在运行上会是同一个 bug 的另一副面孔：
   * 「帮我起个开发服务器」起完就没。
   *
   * 收场入口与两者之间那条**刻意的不对称**（按停掐成员、不掐进程）写在
   * `session-pools.ts` 的文件头，那里有一张表。
   */
  private readonly pools = createSessionPools();
  /** 跨运行共享，使新一轮能取消上一轮仍在执行的记忆候选整理。 */
  readonly memoryProposalExecutions = this.pools.memoryProposals;
  /** 用户与工作区共用的审批策略、长期规则和中央安全审计。 */
  readonly security: HostSecurity;

  /** 目录贡献的通用进程级后台服务；连接占用与宿主收场只在这一处编排。 */
  private readonly pluginBackgroundServices: PluginBackgroundServices;
  private readonly driver: RunDriver;
  /** 见 `HostOptions.transport`：不给即按当前模型档案现造。 */
  readonly transport: ModelTransport | undefined;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** 见 `HostOptions.pluginTrust`：**不给就一个未授信的内核插件都不加载**。 */
  readonly pluginTrust: HostOptions['pluginTrust'];
  /** 见 `HostOptions.onPluginNotice`：不给即写 `stderr`。 */
  readonly onPluginNotice: HostOptions['onPluginNotice'];
  readonly pluginContributions: HostOptions['pluginContributions'];
  /**
   * 本进程的运行时实例标识。孤儿作业回收靠它分辨「别的实例正握着这条作业」与
   * 「上一个实例死了没来得及收场」，而猜错的代价是杀掉正在干的活。
   */
  readonly lifecycleId = randomUUID();
  /**
   * 本进程握着锁的那些会话。
   *
   * 记这一份是为了**正常退出时能还回去**。死持有者已经能被接管，所以这不影响
   * "刷新之后还能不能接着聊"；它影响的是排障那行日志还有没有用——接管一把死锁会
   * 往 stderr 留痕，而如果正常重启也留下同一行，真正的崩溃就淹在噪音里。
   * **留在盘上的锁，才说明上一次不是正常退出。**
   */
  private readonly heldLocks: HeldLocks;
  /**
   * 退订「腾出一格」那条通知。**收场时要调**：在飞的运行会在 `dispose()` 之后才
   * 收尾并还格子，而那一下会去泵队列——在一个已经拆掉的宿主上起一轮新的运行。
   * 今天的结局是一条被兜住的失败，不致命，但"正在收场却去开新活"本身就不对。
   */
  private readonly stopPumping: () => void;
  /** 所有关停入口共享同一条异步收场，不允许越过仍在执行的 disposer。 */
  private disposing: Promise<void> | undefined;

  constructor(options: HostOptions) {
    this.processSupervisor = options.processSupervisor;
    this.userId = options.userId ?? DEFAULT_USER_ID;
    this.process = createHostProcessContext(options);
    this.security = createHostSecurity(this.process, this.userId);
    this.runBudget = createRunBudget(options.maxConcurrentRuns ?? DEFAULT_MAX_CONCURRENT_RUNS);
    this.subprocessBudget = createSubprocessBudget(
      options.maxSubprocesses ?? DEFAULT_MAX_SUBPROCESSES,
    );
    this.pid = options.pid ?? process.pid;
    this.driver = options.driver ?? defaultDriver;
    this.transport = options.transport;
    this.env = options.env ?? process.env;
    this.pluginTrust = options.pluginTrust;
    this.onPluginNotice = options.onPluginNotice;
    this.pluginContributions = options.pluginContributions;
    this.pluginBackgroundServices = createPluginBackgroundServices(this);
    // 先把控制器挂到实例上，再允许插件通过 Agent 订阅反向调用 `onEnvelope()`。
    this.pluginBackgroundServices.start();
    this.heldLocks = new HeldLocks(this.process.docs, this.pid, this.lifecycleId);
    /*
     * **腾出一格就去看还有谁在排队。**
     *
     * 挂在预算上而不是挂在 run driver 的收尾里，是因为"谁腾出来的"与"该轮到谁"是
     * 两件事：收尾那一处只看得见自己那条会话的队列，于是一条被**别人**占满预算而
     * 排队的会话永远没人来跑它（用户看到的是「一直排队中」）。预算是宿主一份的账，
     * 放行的判断也就只能落在宿主这一层。
     */
    this.stopPumping = this.runBudget.onRelease(() => {
      pumpQueuedSessions(this);
    });
    wireHostServices(this);
  }

  onEnvelope(listener: FrameListener): () => void {
    this.listeners.add(listener);
    const release = this.pluginBackgroundServices.retain();
    return () => {
      release();
      this.presentationRecovery.detachAll(this.attached.get(listener) ?? [], listener);
      this.listeners.delete(listener);
      this.attached.delete(listener);
    };
  }

  dispose(): Promise<void> {
    if (this.disposing !== undefined) {
      return this.disposing;
    }
    disposeUploads(this);
    // **先退订队列泵**：在飞的运行会在这之后才还格子，而那一下会去起一轮新的。
    this.stopPumping();
    stopPluginRunPreparations(this);
    // **先收长驻进程**：它们是这个进程唯一会留下的、没有任何人认得的孤儿。
    this.pools.close();
    this.disposing = finishHostDisposal(
      [
        this.presentationRecovery.dispose(),
        closeHostPluginDataScopes(this),
        this.pluginBackgroundServices.close(),
      ],
      this.workspaces.values(),
      this.process,
    );
    return this.disposing;
  }

  async closeExternalAgents(): Promise<void> {
    await closeExternalRuntime(this);
  }

  setPluginBackgroundServicesEnabled(pluginIds: ReadonlySet<string>): Promise<void> {
    return this.pluginBackgroundServices.setEnabledPluginIds(pluginIds);
  }

  closePluginBackgroundServices(): Promise<void> {
    return this.pluginBackgroundServices.close();
  }

  /**
   * 相位既是**给人看的**，也是**门闩**：`submit` 撞上 `running` 只把消息入队，
   * 而唯一出队的地方是 run driver 的 `finally`。
   *
   * 因此**父运行一结束就必须落 `idle`**，哪怕还有子代理在飞。上一版为了不让界面
   * 说"已完成"把它压住过，代价没算清：子代理可能永远不落地（运行被中止、宿主重启、
   * 报告那一帧丢了），压住的是一个没有兜底的等待——会话就此卡死，此后每一句话都
   * 只是入队，永远没人来跑它。用户看到的是发出去没有任何反应。
   *
   * 「还有没有活儿在跑」交给界面自己看：`subagent.started` 之后没有报告就是在跑，
   * 那张卡片本来就在转。用相位去表达它，等于让一个显示需求去动门闩。
   */
  emitStatus(sessionId: string, phase: SessionPhase, reason?: string, stopped?: boolean): void {
    this.sessions.setPhase(sessionId, phase);
    // 那个三元本来就有一份在 `envelope.ts`（`statusEnvelope`）——这里再写一遍，
    // 就是同一个信封形状的第二个真相源。
    this.broadcast(statusEnvelope(sessionId, phase, reason, stopped));
  }

  /**
   * 发给**所有连着的客户端**，不看它们订阅了哪条会话。
   *
   * 与 `emitFrame` 的区别是范围：帧属于某一条会话、要按序号去重、只发给 `attach`
   * 过它的人；这里这几种（相位、会话新增、客户端配置变更）谁都收得到。
   */
  private broadcast = (envelope: AgentEnvelope): void =>
    broadcastEnvelope(this.listeners, envelope);

  /**
   * 桌面客户端自己的状态被改了（今天只有外观一种）。**广播给所有连着的客户端**。
   *
   * 与 `emitFrame` 的区别不是范围而是种类：帧属于某一条会话、要按序号去重、要能
   * 重放；这一条谁都不属于，它只说"你手里那份配置过期了，去重读"。用帧去表达它，
   * 转录里会多出一条谁也读不懂的记录，而没订阅那条会话的窗口照样收不到。
   */
  readonly emitDesktop = (change: 'appearance'): void =>
    this.broadcast({ type: 'desktop', change });
  readonly emitCatalog = (topic = 'assets'): void =>
    this.broadcast({ type: 'catalog', change: topic });

  emitExternalMonitor(workspaceId: string, version: number): void {
    this.broadcast({ type: 'external-monitor', workspaceId, version, epoch: this.lifecycleId });
  }

  emitFrame(sessionId: string, frame: ServerFrame): void {
    /*
     * **这一帧是哪一轮的，由帧自己说了算。**
     *
     * 序号按运行计数，去重的作用域必须跟着运行走；而"当前 journal 的运行标识"回答的
     * 是另一个问题——**此刻**在跑哪一轮。两者在迟到帧上必然不同：上一轮派出去的成员
     * 比团长活得久，收场帧发出来时那一轮的 journal 早就 `dropJournal` 掉了（此时取到
     * `undefined`），若用户已经发了下一句，取到的更是**下一轮**的标识。
     *
     * 后果不是多一帧，是**下一轮少一帧**：迟到的第 14 号被记进下一轮的账，下一轮真正
     * 的第 14 号随即被当成重复丢掉。帧头的 `runId` 是必填的（`protocol/seq.ts` 的
     * `makeHead` 逐帧写），照它走一次都不会猜错。
     */
    if (!this.sessions.rememberFrame(sessionId, frame.seq, frame, frame.runId)) {
      return;
    }
    this.deliverScoped(sessionId, { type: 'frame', sessionId, frame });
  }

  /**
   * **把一个本机网页交给界面的预览区**（`topos-preview-open-url` D1）。
   *
   * 只发给订过这条会话的客户端：地址属于这条会话。**不进内存帧表、不参与重放**——
   * 理由写在 `types.ts` 的 `preview` 那一档上（重放会把早已不存在的本机服务挨个再弹一遍）。
   */
  emitPreview(sessionId: string, url: string): void {
    this.deliverScoped(sessionId, { type: 'preview', sessionId, url });
  }

  /** 此刻有没有客户端正看着这条会话。判据与理由见 `session-frames.ts` 的 `hasAttachedViewer`。 */
  hasViewer(sessionId: string): boolean {
    return hasAttachedViewer(this.attached, sessionId);
  }

  /**
   * **这条会话此刻排着什么**，全量快照发给订着它的那些客户端。
   *
   * 走 {@link deliverScoped} 而不是 `broadcast`：队列项装的是用户原文（见 `types.ts`
   * 那一档的说明）。
   */
  emitQueue(sessionId: string): void {
    const items = publicQueueItems(
      externalQueueOf(this, sessionId) ?? this.sessions.queueOf(sessionId),
    );
    this.deliverScoped(sessionId, { type: 'queue', sessionId, items });
  }

  /**
   * 只发给 **`attach` 过这条会话的**监听器。
   *
   * 与 `broadcast` 泾渭分明：那一条发给所有连着的客户端、不看订阅，只适合相位、
   * 会话新增、客户端配置这类谁都该知道的事。带内容的一律走这里。
   */
  deliverScoped(sessionId: string, envelope: AgentEnvelope): readonly FrameListener[] {
    return deliverScopedEnvelope(this.listeners, this.attached, sessionId, envelope);
  }

  attach(listener: FrameListener, sessionId: string, fromSeq = 0): void | Promise<void> {
    let set = this.attached.get(listener);
    if (set === undefined) {
      set = new Set();
      this.attached.set(listener, set);
    }
    // 补发哪些帧、以及**重复 attach 为什么一帧都不补**：见 `session-frames.ts` 文件头。
    const frames = attachFrames({
      journal: this.journals.get(sessionId),
      remembered: this.sessions.framesAfter(sessionId, fromSeq),
      fromSeq,
      resent: set.has(sessionId),
    });
    set.add(sessionId);
    /*
     * **一条信封交完，与历史投影那条路同一个道理**（`history-replay.ts` 写着全部论证）：
     * 客户端每收一条信封折一次状态、重画一次界面。
     *
     * 这一条不是理论上的：`useSessionAttach` 永远从第 0 号帧起订，所以只要后台服务活着
     * 而 agent 连接换了一条——刷新界面、socket 抖动重连、壳重启 webview 而不重启后台
     * 服务——这条会话攒着的整份内存帧就会一次推过来。逐帧发的话，用户报的「历史一直在
     * 回放」原样回来，只是范围从整个工作区缩到了一条会话。
     *
     * **不打 `replay` 标记**：这些帧是本进程里真实发生过的，不是投影出来的。粒度变了，
     * 每一帧在客户端走的仍是同一个分支（`live-state.ts` 的 `applyOneFrame`）。
     *
     * **一帧都没有就一条都不发**：空信封只会让客户端白折一次。
     */
    if (frames.length > 0) {
      deliverEnvelope(listener, { type: 'frames', sessionId, frames });
    }
    const session = this.sessions.get(sessionId);
    if (session !== undefined) {
      /*
       * **收尾这一条把"还等不等人答"一次说清**（`AgentEnvelope` 的 `pending`）。
       *
       * 上面补发的帧里可能有当初那次审批的 `request` 帧——内存帧表从不清空，而它
       * 与一次**活着的**提问在帧上长得一模一样。客户端凭帧只能猜，猜的结果是用户
       * 退出应用再打开之后，一条早就答过的审批又摆到面前等着点。
       *
       * 停着的槽在 `RequestHub` 手里，兑现了就删；所以这里给的是事实而不是推断。
       * 位置**必须在补发之后**：客户端拿它整体替换，早于那批帧就会被随后到达的
       * 历史帧重新塞满。
       */
      deliverEnvelope(listener, {
        type: 'status',
        sessionId,
        phase: session.phase,
        pending: this.requests.list(sessionId).map((one) => ({ id: one.id, request: one.request })),
      });
      /*
       * **队列也补一条**，理由与上面那条 `pending` 一字不差：刚连上来的客户端手里没有
       * 任何队列，而队列的变更是广播出去的——它没赶上的那些，只有这里补得回来。
       * 队列为空时发的是**空表**而不是不发（同 `types.ts` 那一档）。
       *
       * 借 `emitQueue` 而不是就地拼一遍：此刻这个监听器已经在 `attached` 里，它收得到；
       * 其余订着这条会话的人会**多收一份全量快照**，而全量快照是幂等的——重复发一次
       * 不会错，换来的是这一份的构造只有一个落点。
       */
      this.emitQueue(sessionId);
      void refreshExternalQueue(this, sessionId);
    }
    return this.presentationRecovery.schedule(sessionId, listener);
  }

  /**
   * 把本进程接管前的会话日志投影成前缀，随后由 `attach` 补本进程内存帧的后缀。
   *
   * `adoptIfOnDisk` 会在任何新输入落盘前记下分界序号。两侧据此互不重叠：不漏掉重启前
   * 的第一条用户消息，也不把重启后的内容画两遍。生产接线必须先调本方法再调 `attach`，
   * 否则旧前缀会落到新后缀之后。
   */
  async replayHistory(listener: FrameListener, sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    const snapshot = await replayHistoricalPrefix({
      enabled:
        this.attached.get(listener)?.has(sessionId) !== true &&
        (session === undefined || session.historyThroughSeq !== undefined),
      workspaceId: session?.workspaceId ?? this.selectedWorkspaceId,
      workspaceOf: (workspaceId) => this.workspaceOf(workspaceId),
      sessionId,
      ...(session?.historyThroughSeq === undefined
        ? {}
        : { throughSeq: session.historyThroughSeq }),
      emit: (envelope) => deliverEnvelope(listener, envelope),
    });
    this.presentationRecovery.replayed(sessionId, listener, snapshot);
  }

  detach(listener: FrameListener, sessionId: string): void {
    this.attached.get(listener)?.delete(sessionId);
    this.presentationRecovery.detach(sessionId, listener);
  }

  journalOf(sessionId: string, runId: string): ServerJournal {
    const existing = this.journals.get(sessionId);
    if (existing !== undefined) {
      return existing;
    }
    const journal = createServerJournal({ runId });
    this.journals.set(sessionId, journal);
    return journal;
  }

  dropJournal(sessionId: string): void {
    this.journals.delete(sessionId);
  }

  /**
   * 桌面端自己的那点状态：用哪个用户目录、上次开的是哪个工作区。
   *
   * 与命令行的 `cli/config.json` 对称，**谁也不读谁的**——让客户端跟着另一个
   * 宿主的配置走，就是"app 的行为被命令行决定"，而它们是两个独立的工作台。
   */
  async desktopSettings(): Promise<DesktopConfig> {
    return readDesktopConfig(this.process.home);
  }

  /**
   * 记住这次选的工作区。**合并写入**：只记一次选择不该把用户名抹掉——
   * 那会让下次启动悄悄换一个用户目录，界面一片空白而没有任何解释。
   */
  async rememberWorkspace(workspaceId: string): Promise<void> {
    writeDesktopConfig(this.process.home, { workspaceId });
  }

  async rememberAppearance(appearance: DesktopAppearance): Promise<void> {
    writeDesktopConfig(this.process.home, { appearance });
  }

  /**
   * 记住用户希望被怎么称呼。配置、那一节提示词、以及已开工作区的提示词缓存
   * **三件一起处理**——少了最后一件就是"界面改了模型还叫旧的"，见 `user-prompt.ts`。
   */
  async rememberName(displayName: string): Promise<void> {
    await rememberUserName(this.process.home, displayName);
    dropPromptCaches(this.workspaces.values());
  }

  listDesktopPets = (): readonly StoredDesktopPet[] => readUserPets(this.process.home);

  /**
   * 本工作区的会话：**内存里活着的 + 盘上留下的**。
   *
   * 会话表是纯内存的（见 `session-table.ts`），进程一重启就空了；而
   * `<ws>/sessions/` 底下那些日志字节全都还在。只报内存那一份的后果是
   * 用户重开客户端发现昨天的对话一条都不在——他看到的是"数据没了"。
   *
   * **活的那份优先**：同一个会话既在内存里跑着、又在盘上有日志时，
   * 报的必须是带着 `run` 与真实 `phase` 的那一份。反过来盖，界面会把一个
   * 正在跑的会话画成闲置的。
   *
   * 历史会话一律 `idle`：它确实没在跑，谎报 `running` 会让界面一直转圈
   * 等一个永远不会来的事件。
   */
  /**
   * 这个工作区里**用户的那些对话**。
   *
   * **派生会话一律不列**——子代理（`childSessionIdOf`）与团队成员
   * （`memberSessionIdOf`）两种都是。它们跑在自己的会话上，而那些日志与用户的对话
   * 住在同一个 `<ws>/sessions/` 目录。不挡的话，sidecar 一重启、界面一刷新，
   * 任务列表里就多出几条裸 UUID——用户从来没开过这些对话。而且派生标识
   * **以父标识开头**，侧栏一截断，屏幕上就是两行看着一模一样的记录。
   *
   * 判定用 `isDerivedSessionId`（`session-logs.ts`）**这一个**，不在这里另写一条：
   * 成员那一路正是这么漏掉的——本方法当初只挡了 `--sub-`，而统计那一侧两种都挡，
   * 于是同一个宿主的两处对"这是不是用户的对话"给出相反答案。成员会话在本宿主上
   * 真的会开出来，不是理论上的形状。
   *
   * **两路都要挡**：盘上恢复的那一路，和内存里正跑着的那一路。只挡前者的话，
   * 正在动的那个派生会话照样冒出来，而它恰恰是用户最可能看见的那一个。
   *
   * 藏起来不等于丢掉：子代理的进展以 `subagent.*` 事件回到**父会话的转录**里，
   * 成员走 `member.*`，那才是它们该出现的地方；结论还带着 `locator` 进资料库。
   */
  async listSessions(workspaceId?: string): Promise<readonly HostSession[]> {
    return listHostSessions(this, workspaceId);
  }

  readonly listAllSessions = async () => listVisibleSessions(this);

  async workspaceOf(workspaceId: string): Promise<WorkspaceContext> {
    const cached = this.workspaces.get(workspaceId);
    if (cached !== undefined && !cached.disposed) {
      await openHostPluginWorkspaceScope(this, workspaceId);
      return cached;
    }
    const workspace = await openWorkspaceContext(this.process, {
      userId: this.userId,
      workspaceId,
      promptDirs: workspacePromptDirs(this, workspaceId),
    });
    await restoreSandboxRoot(workspace);
    this.workspaces.set(workspaceId, workspace);
    await openHostPluginWorkspaceScope(this, workspaceId);
    return workspace;
  }

  /**
   * 这个用户**所有**工作空间里的产物。
   *
   * 单工作空间那一档（`library.search`）不动：在某个空间里干活时，看到别的空间的
   * 产物是干扰。两种需求都真实，所以由调用方说明要哪一种，而不是换掉原来的行为。
   *
   * 每条带着出处（`workspaceId`）——不带的话总览里两个同名文件没有任何办法分辨。
   *
   * **还带着「交付目录里那个文件还在不在」**，因此要按出处逐个取工作区根。取根走的是
   * `workspaceOf`（有缓存，且客户端进门第一件事 `workspace.list` 已经把每个空间都开过
   * 一遍），所以这里实际上不多开任何一个；打不开的那个空间那一位缺席，不当成"没了"。
   */
  async searchAllArtifacts(query?: ArtifactQuery) {
    const entries = await searchUserArtifacts(this.process, this.userId, query);
    return searchAllLibraries(entries, (id) => this.workspaceOf(id));
  }

  readonly listWorkspaces = async () => listVisibleWorkspaces(this);

  readonly renameWorkspace = async (workspaceId: string, name: string) =>
    renameWorkspaceListing(this, workspaceId, name);

  readonly removeWorkspace = async (workspaceId: string) => hideWorkspaceListing(this, workspaceId);

  /**
   * 新建一个工作空间。
   *
   * `root` 是用户在界面上选的文件夹；**不给就落在 `~/topos/<id>`**——那是他实际
   * 干活的地方，而 `~/.topos` 是配置与审计链的地方，是个隐藏目录，用户在文件
   * 管理器里找不到自己的东西。
   *
   * 缺省在这一层算而不是让 core 去推：core 一旦自己碰用户主目录，任何只给了
   * 临时 `home` 的调用方都会莫名其妙地往真实的 `~` 写文件。
   */
  async createWorkspace(
    workspaceId: string,
    name?: string,
    root?: string,
  ): Promise<{ id: string; name: string }> {
    const workspace = await createHostWorkspace(this, workspaceId, name, root);
    this.workspaces.set(workspaceId, workspace);
    await openHostPluginWorkspaceScope(this, workspaceId);
    return rememberVisibleWorkspace(this, workspace, name ?? workspace.manifest.name);
  }

  selectWorkspace(workspaceId: string): { workspaceId: string } {
    this.selectedWorkspaceId = workspaceId;
    return { workspaceId };
  }

  readonly currentSeq = (sessionId: string): number => this.sessions.get(sessionId)?.lastSeq ?? 0;

  readonly platform = createPluginPlatform(this);

  async createSession(
    sessionId: string | undefined,
    workspaceId: string | undefined,
    engine?: ExternalSessionSelection,
  ): Promise<HostSession> {
    const workspace = workspaceId ?? this.selectedWorkspaceId;
    if (workspace === null || workspace === undefined) {
      failWorkspace();
    }
    const id = sessionId ?? randomUUID();
    await this.heldLocks.acquire(id);
    /*
     * **记下这一刻**：一条刚建、还没说过话的会话在盘上一个字节都没有，
     * 它的时刻只可能来自这里。没有它，新建的任务在列表里排到哪儿全看运气。
     */
    const created = this.sessions.create(id, workspace, Date.now());
    try {
      await openHostPluginSessionScope(this, workspace, id);
      await configureExternalSession(this, created, engine);
    } catch (error) {
      this.sessions.remove(id);
      await this.heldLocks.release(id);
      throw error;
    }
    const session = await withSessionEngine(this, created);
    /*
     * **先说"多了一条"，再说它的相位。**
     *
     * 反过来的话那条 `status` 到达时客户端手里还没有这条会话，它会被原样丢掉
     * （客户端只更新自己已经知道的那些）。而这一条本身也不能省：会话不只由用户
     * 在界面上新建，后台能力也可以自己开一条——少了这句话，那条任务
     * 在列表里根本不出现，要重启客户端才看得见（见 `AgentEnvelope` 的 `session` 档）。
     */
    const presented = await withPluginSessionPresentation(this, session);
    this.broadcast({
      type: 'session',
      session: presented,
    });
    this.emitStatus(id, 'idle');
    return session;
  }

  /**
   * 内存里没有、但盘上有日志的会话：**把它接回内存表**。
   *
   * 会话表是纯内存的，sidecar 一重启就空了；而 `listSessions` 会把盘上留下的会话
   * 也列出来、`replayHistory` 还会把历史投影回界面。少了这一步，用户看到的是：
   * 会话在列表里、点进去有内容、**发一句就报「会话 X 不存在」**——读那一路认盘上的，
   * 写那一路只认内存里的，而界面上没有任何东西说得出这个区别。
   *
   * **盘上也没有就什么都不做**，让后面的 `require` 照常抛：那是真的不存在，
   * 凭空造一个只会让一个拼错的标识悄悄变成一个新会话。
   */
  private async adoptIfOnDiskOnce(sessionId: string, force: boolean): Promise<void> {
    if (!force && this.sessions.get(sessionId) !== undefined) {
      return;
    }
    const workspaceId = this.selectedWorkspaceId;
    if (workspaceId === null) {
      failWorkspace();
    }
    try {
      const workspace = await this.workspaceOf(workspaceId);
      /*
       * **存在性判定 force 也要过。** force 跳过的只是「持有者还活着」那一条。
       * 连这条一起跳过的话，一个敲错的标识会被当场造成一个新会话加一把新锁，
       * 而那正是上面那段注释说不许发生的事——只不过换成从接管这条路进来。
       *
       * 盘上没有日志时**还要看一眼锁**：接管针对的正是"别人正握着"，而一条刚
       * 建起来、还没说过话的会话在盘上什么都没有，只有那把锁能证明它存在。
       */
      if (!(await listSessionIds(workspace)).includes(sessionId)) {
        if (!force) {
          return;
        }
        if ((await readLock(this.process.docs, sessionId)) === null) {
          throw new HostError(
            'SESSION_NOT_FOUND',
            `会话 ${sessionId} 不存在，它可能已被删除，或从未创建成功。` +
              '请在左侧的「任务」列表中另选一条，或点「新建任务」重新开始。',
          );
        }
      }
      await this.heldLocks.acquire(sessionId, { force });
      /*
       * **接回来就不再是归档的，但必须先拿到锁。**
       *
       * 归档现在只打标记（不再 `drop` 日志），于是盘上的日志还在，这条路照样接得回来。
       * 不清标记的话，同一条会话会**同时**躺在两个列表里：任务列表（内存表那一半不过
       * 归档判定）与归档页（盘上标记还在）。更糟的是归档页上那颗永久删除只问"归没归过
       * 档"，于是它会在一次运行正写日志的中途把整条流删掉。
       *
       * **顺序不能反。** 写在 `acquire` 之前的话，一次因为"别的活进程正握着它"而失败的
       * 提交会顺手把这条会话解档：用户什么都没做成，它却离开了归档页、回到了任务列表，
       * 而且从此在归档页上删不掉（永久删除只认归档过的）。写在这里，失败的那一路
       * 一个字节都不碰。
       *
       * 走到这里意味着有人正要用这条会话（提交、接管、连接器绑定的助理来了新消息），
       * 而"又被用起来了"与"收在归档里"是互斥的两件事——清标记即恢复，与用户在归档页
       * 上按下「恢复」是同一个结果。
       */
      await clearSessionArchived(workspace, sessionId);
      if (this.sessions.get(sessionId) === undefined) {
        /*
         * 这里记下的是**接管这一刻**，不是它当初开始的时刻——它只是兜底，
         * 用在存储后端答不出写入时刻的那种降级里。列表排序一律以盘上第一份字节的
         * 时刻为准（`withCreatedAt`），否则用户点开一条去年的对话，它会当场跳到
         * 今天新建的任务前面。
         */
        this.sessions.create(sessionId, workspaceId, Date.now());
        const records = await openSessionLog({ store: workspace.events, sessionId }).records();
        this.sessions.setHistoryBoundary(sessionId, records.at(-1)?.seq ?? 0);
      }
    } catch (error: unknown) {
      /*
       * **「被别的进程握着」必须原样往外抛。**
       *
       * 此前这里是个空 `catch`，于是那个会话真实的处境（另一个 host 正握着它）
       * 被换成了后面 `require` 那句「会话 X 不存在」——一句假话。用户按着它去找
       * "我的对话没了？"，而字节一直好好躺在盘上；排障的人也看不出发生了什么。
       *
       * 其余的（工作区打不开、日志目录读不动）仍然交给 `require` 去说话：
       * 那些确实是"这个会话在本进程里不可用"，另造一种失败只会多一条读不懂的错误。
       */
      if (error instanceof HostError && error.code === 'SESSION_LOCKED') {
        throw error;
      }
    }
  }

  /**
   * **强制接管**一条被别端握着的会话。
   *
   * 只有用户显式按下那个按钮才会走到这里。抢过来意味着两个写者可能同时写同一份
   * 会话日志——那正是这把锁存在的全部理由，所以它不能是自动行为。撞上这条的现实
   * 场景多半是"另一个自己忘了关的窗口"，而那个判断只有用户做得出。
   *
   * 抢完要真的把会话接进内存表：否则按钮按下去只是锁换了个名字，发消息照旧报
   * 「会话不存在」。
   */
  async takeoverSession(sessionId: string): Promise<{ sessionId: string }> {
    await this.adoptIfOnDisk(sessionId, true);
    this.emitStatus(sessionId, 'idle');
    return { sessionId };
  }

  async archiveSession(sessionId: string): Promise<void> {
    const held = this.sessions.get(sessionId);
    const workspaceId = held?.workspaceId ?? this.selectedWorkspaceId;
    this.sessions.interrupt(sessionId, '该会话已归档');
    // 会话是这两样的作用域：作用域没了，挂在它下面的人与进程都不该继续跑。
    dropSessionPools(this.pools, sessionId, '该会话已归档');
    if (workspaceId !== null && workspaceId !== undefined) {
      await closeHostPluginSessionScope(this, workspaceId, sessionId);
    }
    this.sessions.remove(sessionId);
    this.dropJournal(sessionId);
    this.writeLocks.releaseAll(sessionId);
    await this.heldLocks.release(sessionId);
    if (workspaceId !== null && workspaceId !== undefined) {
      /*
       * **只打标记，一个字节都不删。**
       *
       * 这里从前先问一句 `typeof workspace.events.drop === 'function'`，有就把整条会话流
       * 从盘上删掉。本地事件存储恰好给得出 `drop`，所以桌面端那枚看着像"收起来"的按钮
       * 做的是销毁——界面上没有一处说出这件事，也没有任何一条路能找回来。
       *
       * 拿走字节的现在只有一条路：归档页里的永久删除（`archived-tasks.ts`），它自己
       * 要求目标已经归档，并且由用户在确认框里点头。
       */
      await markSessionArchived(await this.workspaceOf(workspaceId), sessionId);
    }
  }

  /**
   * 把本进程握着的会话锁**全部还回去**。收场路径调它（`shutdownHost`）。
   *
   * 一把还不动不许连累其余：盘满、目录被删、权限变了——这些都不该让剩下几把
   * 留在盘上，而那正是下一次启动要去接管、并留下一行噪音的东西。
   * 失败只记一行 stderr：进程正在退出，没有别的地方还能说话。
   */
  async releaseSessionLocks(): Promise<void> {
    await this.heldLocks.releaseAll();
  }

  /**
   * 在飞成员名册的**池子**。装配点与执行体拿的必须是同一个池子——它按会话索引，
   * 而"按会话"正是那条修好的 bug 的形状（成员的中止信号挂会话，不挂团长那一次运行）。
   *
   * 交出去的是池子而不是某一份名册：派生出去的运行（成员自己、团长派的子代理）跑在
   * 自己的会话上，按会话取到的必然是一份空名册，于是"派生运行不许继承在飞名单"
   * 在结构上成立（论证写在 `@topos/plugin-team` 的 `runtime.ts` 文件头）。
   */

  /**
   * 长驻进程池子。装配点（`run-driver.ts`）与收场路径拿的必须是同一个——各拿一份的话，
   * 归档掐的是一本空账，而真正在跑的那些没有任何人认得。
   */
  readonly background: BackgroundPool = this.pools.background;

  interruptSession(sessionId: string): { ok: true } {
    /*
     * **还没轮到的那些话也要撤下来。**
     *
     * 一条卡在「排队中」的会话没有 `abort` 可掐——那个回调是运行真跑起来时才绑的。
     * 只掐运行的话，用户按下停止之后这条会话既跑不起来也停不掉：队列里那句话还在，
     * 预算一腾出来它又自己冒出来跑一遍。实测现象是「一直排队中，取消不掉」。
     */
    cancelQueuedInput(this, sessionId);
    // **这一种才是"用户知道自己停了什么"**，界面据此保持静默；其余几种都要说出口。
    this.abortCurrentRun(sessionId, USER_STOP_REASON);
    return { ok: true };
  }

  /**
   * 掐掉当前那一轮，**一个字都不碰队列**。
   *
   * 与 {@link interruptSession} 的差别就是队列那一半，而那是**语义差别**：按停止说的
   * 是「这件事别干了」，所以它还要把排着的话一起撤掉；插队说的是「先干这个」，
   * 清了队列等于把用户其余排着的话一并删了。
   *
   * **连带掐成员。** 摘掉父信号之后不掐它们，就意味着"停了但还在烧钱、还在改文件"；
   * 它们的终态因此是 `interrupted` → 工作项 `cancelled`。
   *
   * **长驻进程刻意不掐**（`session-pools.ts` 文件头那张表）：这里说的是「这一轮别干
   * 了」，而后台进程的全部意义就是活过这一轮。一并收走的话，用户每按一次停就顺手
   * 关掉自己的开发服务器。
   */
  abortCurrentRun(sessionId: string, reason: string): void {
    this.sessions.interrupt(sessionId, reason);
  }

  /*
   * 档案面那四件事的实体在 `model-doc.ts`（那份文件本来就是这一摊，而这份顶到了
   * `max-lines` 的 500 行上限）。这里只留转发，公开面一个字没变。
   */
  readonly listModels = () => listModelsFor(this.process.docs, capabilityBlocksOf(this));

  async upsertModel(profile: ModelProfile | LegacyHostModelProfile, apiKey: string | undefined) {
    return upsertModelFor(this.process.docs, profile, apiKey);
  }

  async selectModel(profileId: string) {
    return selectModelFor(this.process.docs, profileId);
  }

  /** 这次运行该用哪个端点。**点名了不改写全局默认**，理由见 `transportPartsFor`。 */
  async requireModel(profileId?: string) {
    return transportPartsFor(this.process.docs, profileId);
  }

  async submit(...args: SubmitInputArgs): Promise<HostSession> {
    await this.adoptIfOnDisk(args[0]);
    return submitHostInput(this, args, (sessionId, input) =>
      this.dispatchInput(sessionId, input, false),
    );
  }

  /**
   * **把队里那一句放行**。只有队列泵调它（`run-queue.ts`）。
   *
   * 与 `submit` 的唯一区别是**不再过排队那道闸**：这一句正是从队列里认领出来的，
   * 再判一次"该不该排队"必然得到"该"——它自己就是那个 backlog，于是这条会话
   * 一句话都跑不动。这也是这个入口存在的全部理由。
   */
  async resumeQueued(sessionId: string, input: QueuedInput): Promise<HostSession> {
    return this.dispatchInput(sessionId, input, true);
  }

  /**
   * 一句话到底是跑起来还是进队列。
   *
   * `fromQueue` 分开的是**判据**，不是路径：来自队列的那一句已经排过队了，此刻只需
   * 确认预算还容得下它（前面那几个 `await` 期间可能又被占满）——容不下就原样放回
   * **队首**，顺序不能乱。
   */
  private async dispatchInput(
    sessionId: string,
    input: QueuedInput,
    fromQueue: boolean,
  ): Promise<HostSession> {
    // 先解析一次：档案不存在时**在派活之前**就报错，而不是让 run 起来再炸。
    await this.adoptIfOnDisk(sessionId);
    if (await routeExternalUserInput(this, sessionId, input, fromQueue)) {
      return this.sessions.require(sessionId);
    }
    await this.requireModel(input.modelProfileId);
    const session = this.sessions.require(sessionId);
    const reservation = await reserveAuditedRun(this, sessionId, input, session.phase, fromQueue);
    if (reservation === undefined) {
      return this.sessions.get(sessionId) as HostSession;
    }
    const budgetLease = reservation.lease;
    /*
     * **这一轮真的要跑了，把用户说的这一句记进帧表并发出去**（`emitFrame` 一次做完两件
     * 事；从前是「记而不发」，改动的原委见 `session-frames.ts` 的规矩一）。
     *
     * 位置卡在这里而不是方法开头：上面那条早返回把文本压进了队列，那一句要等**下一次**
     * 放行才真的开跑。在开头记的话，排队的那句会被记两遍——重新连上去的人看到
     * 同一句话并排出现两次。
     */
    if (input.pluginPreparationComplete !== true) {
      this.emitFrame(sessionId, userTurnFrame(input.text, input.at));
    }
    this.sessions.setActiveInput(sessionId, input.inputId);
    try {
      await this.driver(this, { ...input, sessionId, budgetLease });
    } catch (error: unknown) {
      /*
       * **这一轮没起来，队里压着的那句不许跟着沉掉。**
       *
       * 善后落在这一层而不是 driver 里：这里是每一个 driver 的调用点，规矩因此
       * 只写一遍。写进 `defaultDriver` 的话，换一个实现就要重做一次，而漏掉的现象
       * 是"发出去的第二句石沉大海"——没有任何一处会报错。
       */
      this.sessions.setActiveInput(sessionId, undefined);
      reservation.releaseDispatch();
      this.runBudget.cancelReservation(budgetLease);
      this.runBudget.release(budgetLease);
      drainAfterRun(this, sessionId);
      throw error;
    } finally {
      reservation.releaseDispatch();
      this.runBudget.cancelReservation(budgetLease);
    }
    return this.sessions.get(sessionId) as HostSession;
  }

  answerRequest(sessionId: string, id: string, payload: RequestAnswer): boolean {
    return answerRequestWithStatus(this, sessionId, id, payload, this.broadcast.bind(this));
  }
}
