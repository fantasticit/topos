import { randomUUID } from 'node:crypto';

import {
  createProcessContext,
  listSessionIds,
  listWorkspaceIds,
  openWorkspaceContext,
  TOOLS_PRE_EXECUTE,
  type ModelTransport,
  type ProcessContext,
  type ToolPreDecision,
  type ToolPreExecutePayload,
  type WorkspaceContext,
} from '@topos/core';
import { createServerJournal, type ServerFrame, type ServerJournal } from '@topos/core/protocol';

import { createRequestHub, type RequestHub } from './request-hub.js';
import { replayHistoryInto } from './history-replay.js';
import { readDesktopConfig, writeDesktopConfig, type DesktopConfig } from './desktop-config.js';
import {
  createRunBudget,
  createSubprocessBudget,
  PROCESS_TOOLS,
  quotaToolResult,
} from './budget.js';
import { HostError } from './errors.js';
import {
  currentTransportParts,
  listProfiles,
  readModelDoc,
  selectProfile,
  upsertProfile,
  writeModelDoc,
} from './model-doc.js';
import { defaultDriver } from './run-driver.js';
import { acquireLock, releaseLock } from './session-lock.js';
import { createSessionTable } from './session-table.js';
import {
  DEFAULT_MAX_CONCURRENT_RUNS,
  DEFAULT_MAX_SUBPROCESSES,
  DEFAULT_USER_ID,
  type AgentEnvelope,
  type HostSession,
  type ModelProfile,
  type SandboxOption,
  type SessionPhase,
} from './types.js';
import { decideWriteLock, pathOfInput, createWriteLockMap } from './write-lock.js';

export interface HostOptions {
  readonly home: string;
  readonly userId?: string | undefined;
  readonly maxConcurrentRuns?: number | undefined;
  readonly maxSubprocesses?: number | undefined;
  readonly pid?: number | undefined;
  readonly driver?: RunDriver | undefined;
  /**
   * 覆盖模型传输层。**测试注入的就是它**，生产按当前模型档案现造。
   *
   * 与命令行的 `openProcess({ modelTransport })` 同规矩：不给这个口子，
   * "这次到底把哪些工具发给了模型"就只能靠一个真的端点才验得出来，
   * 而那正是最该被自动化守住的一件事。
   */
  readonly transport?: ModelTransport | undefined;
  /** 环境表。**可选能力的开关从这里读**，缺省取 `process.env`。 */
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
}

/**
 * 可选能力的开关：**缺省全开**，显式关掉才关。
 *
 * 键名与命令行那边**刻意同名**：同一台机器上两个宿主对同一句话的理解必须一致，
 * 否则用户会遇到"命令行里关掉了，桌面上还开着"。两份常量各自定义而不共享，
 * 是因为它们分别是两个宿主自己的环境契约（`@topos/core` 不读环境变量）。
 */
export const HOST_ENV_KEYS = {
  work: 'TOPOS_WORK',
  subagent: 'TOPOS_SUBAGENT',
  workflow: 'TOPOS_WORKFLOW',
  team: 'TOPOS_TEAM',
} as const;

/** 关得掉：`0` / `false` / `off` / 空串都算关。其余（含没设）算开。 */
export function capabilityEnabled(
  env: Readonly<Record<string, string | undefined>>,
  key: string,
): boolean {
  const raw = env[key];
  if (raw === undefined) {
    return true;
  }
  const normalized = raw.trim().toLowerCase();
  return normalized !== '0' && normalized !== 'false' && normalized !== 'off' && normalized !== '';
}

export type FrameListener = (envelope: AgentEnvelope) => void;

export interface RunSubmit {
  readonly sessionId: string;
  readonly text: string;
  readonly sandboxMode: SandboxOption;
}

export type RunDriver = (host: ToposHost, submit: RunSubmit) => Promise<void>;

export class ToposHost {
  readonly userId: string;
  readonly process: ProcessContext;
  readonly sessions = createSessionTable();
  readonly requests = createRequestHub();
  /** Task 2 把 run-driver 改到 `parkPermission` 后删除。 */
  get approvals(): RequestHub {
    return this.requests;
  }
  readonly writeLocks = createWriteLockMap();
  readonly runBudget: ReturnType<typeof createRunBudget>;
  readonly subprocessBudget: ReturnType<typeof createSubprocessBudget>;
  readonly pid: number;
  selectedWorkspaceId: string | null = null;
  private readonly workspaces = new Map<string, WorkspaceContext>();
  private readonly journals = new Map<string, ServerJournal>();
  private readonly listeners = new Set<FrameListener>();
  private readonly attached = new Map<FrameListener, Set<string>>();
  private readonly driver: RunDriver;
  /** 见 `HostOptions.transport`：不给即按当前模型档案现造。 */
  readonly transport: ModelTransport | undefined;
  readonly env: Readonly<Record<string, string | undefined>>;
  /**
   * 本进程的运行时实例标识。孤儿作业回收靠它分辨「别的实例正握着这条作业」与
   * 「上一个实例死了没来得及收场」，而猜错的代价是杀掉正在干的活。
   */
  readonly lifecycleId = randomUUID();

  constructor(options: HostOptions) {
    this.userId = options.userId ?? DEFAULT_USER_ID;
    this.process = createProcessContext({ home: options.home });
    this.runBudget = createRunBudget(options.maxConcurrentRuns ?? DEFAULT_MAX_CONCURRENT_RUNS);
    this.subprocessBudget = createSubprocessBudget(
      options.maxSubprocesses ?? DEFAULT_MAX_SUBPROCESSES,
    );
    this.pid = options.pid ?? process.pid;
    this.driver = options.driver ?? defaultDriver;
    this.transport = options.transport;
    this.env = options.env ?? process.env;
    this.wireGates();
  }

  onEnvelope(listener: FrameListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      this.attached.delete(listener);
    };
  }

  dispose(): void {
    for (const workspace of this.workspaces.values()) {
      workspace.dispose();
    }
    this.process.dispose();
  }

  /**
   * 把一个信封交给一个监听器，**它抛错也不许往外冒**。
   *
   * 监听器是客户端那一侧的代码（渲染、转发、日志）。它抛出会顺着广播循环冒回
   * `events` 回调、再冒回 core，最终变成一个无人处理的 rejection——Node 22 对此
   * 的默认反应是退出进程。**一个客户端的渲染出岔子，把整个 sidecar 连同其余
   * 所有会话一起带走**，这个代价和起因完全不成比例。
   *
   * 也不许无声无息：`stderr` 是这个进程唯一的痕迹，吞掉不留印等于让这类问题
   * 永远查不出来。
   */
  private deliver(listener: FrameListener, envelope: AgentEnvelope): void {
    try {
      listener(envelope);
    } catch (error: unknown) {
      process.stderr.write(`[topos-host] 监听器抛错：${String(error)}\n`);
    }
  }

  emitStatus(sessionId: string, phase: SessionPhase, reason?: string): void {
    this.sessions.setPhase(sessionId, phase);
    const envelope: AgentEnvelope =
      reason === undefined
        ? { type: 'status', sessionId, phase }
        : { type: 'status', sessionId, phase, reason };
    for (const listener of this.listeners) {
      this.deliver(listener, envelope);
    }
  }

  emitFrame(sessionId: string, frame: ServerFrame): void {
    // 带上本次运行的标识：序号按运行计数，去重的作用域必须跟着它走。
    const runId = this.journals.get(sessionId)?.runId;
    if (!this.sessions.rememberFrame(sessionId, frame.seq, frame, runId)) {
      return;
    }
    const envelope: AgentEnvelope = { type: 'frame', sessionId, frame };
    for (const listener of this.listeners) {
      if (this.attached.get(listener)?.has(sessionId) === true) {
        this.deliver(listener, envelope);
      }
    }
  }

  attach(listener: FrameListener, sessionId: string, fromSeq = 0): void {
    let set = this.attached.get(listener);
    if (set === undefined) {
      set = new Set();
      this.attached.set(listener, set);
    }
    set.add(sessionId);
    const journal = this.journals.get(sessionId);
    const frames =
      journal === undefined
        ? this.sessions.framesAfter(sessionId, fromSeq)
        : resumeFrames(journal, fromSeq);
    for (const frame of frames) {
      this.deliver(listener, { type: 'frame', sessionId, frame });
    }
    const session = this.sessions.get(sessionId);
    if (session !== undefined) {
      this.deliver(listener, { type: 'status', sessionId, phase: session.phase });
    }
  }

  /**
   * 内存里没有这个会话的帧时，把它的会话日志投影一遍补给这个监听器。
   *
   * `attach` 是同步的、只发内存里的帧，历史会话在内存里一帧都没有——不补这一手，
   * 用户点开昨天那个会话看到的是一片空白。读盘要 `await`，所以它没法并进 `attach`。
   */
  async replayHistory(listener: FrameListener, sessionId: string): Promise<void> {
    if (this.journals.has(sessionId) || this.sessions.framesAfter(sessionId, 0).length > 0) {
      return;
    }
    const workspaceId = this.sessions.get(sessionId)?.workspaceId ?? this.selectedWorkspaceId;
    if (workspaceId === null || workspaceId === undefined) {
      return;
    }
    let workspace: WorkspaceContext;
    try {
      workspace = await this.workspaceOf(workspaceId);
    } catch {
      // 工作区打不开不该让整个客户端起不来，代价至多是这一个会话显示为空。
      return;
    }
    // 走同一个隔离出口：回放帧同样可能撞上一个会抛的客户端监听器。
    await replayHistoryInto({
      workspace,
      sessionId,
      emit: (envelope) => {
        this.deliver(listener, envelope);
      },
    });
  }

  detach(listener: FrameListener, sessionId: string): void {
    this.attached.get(listener)?.delete(sessionId);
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
  async listSessions(workspaceId?: string): Promise<readonly HostSession[]> {
    const live = this.sessions.list();
    const target = workspaceId ?? this.selectedWorkspaceId;
    if (target === null || target === undefined) {
      return live;
    }
    const known = new Set(live.map((session) => session.sessionId));
    let historical: readonly string[] = [];
    try {
      historical = await listSessionIds(await this.workspaceOf(target));
    } catch {
      // 工作区打不开（被删了、还没建）时只报内存那一份：一次列表失败
      // 不该让整个客户端起不来。
      return live;
    }
    const restored = historical
      .filter((sessionId) => !known.has(sessionId))
      .map((sessionId): HostSession => ({ sessionId, workspaceId: target, phase: 'idle' }));
    return [...live, ...restored];
  }

  async workspaceOf(workspaceId: string): Promise<WorkspaceContext> {
    const cached = this.workspaces.get(workspaceId);
    if (cached !== undefined && !cached.disposed) {
      return cached;
    }
    const workspace = await openWorkspaceContext(this.process, {
      userId: this.userId,
      workspaceId,
    });
    this.workspaces.set(workspaceId, workspace);
    return workspace;
  }

  async listWorkspaces(): Promise<readonly { id: string; name: string }[]> {
    const ids = await listWorkspaceIds(this.process, this.userId);
    const rows = [];
    for (const id of ids) {
      const workspace = await this.workspaceOf(id);
      rows.push({ id, name: workspace.manifest.name });
    }
    return rows;
  }

  async createWorkspace(workspaceId: string, name?: string): Promise<{ id: string; name: string }> {
    const workspace = await openWorkspaceContext(this.process, {
      userId: this.userId,
      workspaceId,
      ...(name === undefined ? {} : { name }),
      createIfMissing: true,
    });
    this.workspaces.set(workspaceId, workspace);
    return { id: workspace.workspaceId, name: workspace.manifest.name };
  }

  selectWorkspace(workspaceId: string): { workspaceId: string } {
    this.selectedWorkspaceId = workspaceId;
    return { workspaceId };
  }

  currentSeq(sessionId: string): number {
    return this.sessions.get(sessionId)?.lastSeq ?? 0;
  }

  async createSession(
    sessionId: string | undefined,
    workspaceId: string | undefined,
  ): Promise<HostSession> {
    const workspace = workspaceId ?? this.selectedWorkspaceId;
    if (workspace === null || workspace === undefined) {
      throw new HostError('NO_WORKSPACE', '没有选中的工作区。');
    }
    const id = sessionId ?? randomUUID();
    await acquireLock(this.process.docs, id, this.pid);
    const session = this.sessions.create(id, workspace);
    this.emitStatus(id, 'idle');
    return session;
  }

  async archiveSession(sessionId: string): Promise<void> {
    this.sessions.interrupt(sessionId);
    this.sessions.remove(sessionId);
    this.dropJournal(sessionId);
    this.writeLocks.releaseAll(sessionId);
    await releaseLock(this.process.docs, sessionId);
  }

  interruptSession(sessionId: string): { ok: true } {
    this.sessions.interrupt(sessionId);
    return { ok: true };
  }

  async listModels() {
    const doc = await readModelDoc(this.process.docs, this.process.layout.user(this.userId).dir);
    return { currentId: doc.currentId, profiles: listProfiles(doc) };
  }

  async upsertModel(profile: ModelProfile, apiKey: string | undefined) {
    const dir = this.process.layout.user(this.userId).dir;
    const next = upsertProfile(await readModelDoc(this.process.docs, dir), profile, apiKey);
    await writeModelDoc(this.process.docs, dir, next);
    return { id: profile.id };
  }

  async selectModel(profileId: string) {
    const dir = this.process.layout.user(this.userId).dir;
    const next = selectProfile(await readModelDoc(this.process.docs, dir), profileId);
    await writeModelDoc(this.process.docs, dir, next);
    return { currentId: next.currentId };
  }

  async requireModel() {
    const dir = this.process.layout.user(this.userId).dir;
    return currentTransportParts(await readModelDoc(this.process.docs, dir));
  }

  async submit(sessionId: string, text: string, sandboxMode: SandboxOption): Promise<HostSession> {
    await this.requireModel();
    const session = this.sessions.require(sessionId);
    if (session.phase === 'running') {
      this.sessions.enqueue(sessionId, text);
      return this.sessions.get(sessionId) as HostSession;
    }
    if (this.runBudget.full) {
      this.sessions.enqueue(sessionId, text);
      this.emitStatus(sessionId, 'queued');
      return this.sessions.get(sessionId) as HostSession;
    }
    await this.driver(this, { sessionId, text, sandboxMode });
    return this.sessions.get(sessionId) as HostSession;
  }

  async answerApproval(
    sessionId: string,
    approvalId: string,
    decision: 'allowed-once' | 'rejected',
  ): Promise<boolean> {
    return this.requests.answer(sessionId, approvalId, { type: 'permission', decision });
  }

  private wireGates(): void {
    this.process.registry.events.use(TOOLS_PRE_EXECUTE, (payload, next) =>
      this.gateTool(payload, next),
    );
  }

  private async gateTool(
    payload: ToolPreExecutePayload,
    next: () => Promise<ToolPreDecision>,
  ): Promise<ToolPreDecision> {
    const sessionId = sessionIdOfRun(this, payload.runId);
    if (PROCESS_TOOLS.has(payload.call.name) && this.subprocessBudget.full) {
      const substitute: ToolPreDecision = { kind: 'substitute', result: quotaToolResult() };
      return substitute;
    }
    const rawPath = pathOfInput(payload.input);
    let realpath: string | undefined;
    if (rawPath !== undefined && sessionId !== undefined) {
      try {
        realpath = this.process.pathResolver.realpath(rawPath);
      } catch {
        realpath = rawPath;
      }
    }
    if (sessionId !== undefined) {
      const decision = decideWriteLock({
        toolName: payload.call.name,
        sessionId,
        realpath,
        locks: this.writeLocks,
      });
      if (decision.kind !== 'proceed') {
        return decision;
      }
    }
    return next();
  }
}

function sessionIdOfRun(host: ToposHost, runId: string): string | undefined {
  return host.sessions.list().find((session) => session.run?.runId === runId)?.sessionId;
}

function resumeFrames(journal: ServerJournal, fromSeq: number): readonly unknown[] {
  const result = journal.resume(fromSeq);
  return result.ok ? result.frames : [];
}
