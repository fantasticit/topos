import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';

import {
  createProcessContext,
  isChildSessionId,
  defaultWorkspaceRoot,
  listSessionIds,
  listWorkspaceIds,
  openWorkspaceContext,
  searchUserArtifacts,
  TOOLS_PRE_EXECUTE,
  type ArtifactQuery,
  type ModelTransport,
  type ProcessContext,
  type ToolPreDecision,
  type SandboxSelector,
  type ToolPreExecutePayload,
  type WorkspaceContext,
} from '@topos/core';
import { createServerJournal, type ServerFrame, type ServerJournal } from '@topos/core/protocol';

import { HOST_PROMPT_DIRS } from './prompts.js';
import { createRequestHub, type RequestAnswer } from './request-hub.js';
import { userArtifactRowsOf } from './library-rpc.js';
import { replayHistoryInto } from './history-replay.js';
import {
  readDesktopConfig,
  writeDesktopConfig,
  type DesktopAppearance,
  type DesktopConfig,
} from './desktop-config.js';
import { readUserSkins, removeUserSkin, writeUserSkin, type StoredSkin } from './desktop-skins.js';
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
import { HeldLocks } from './held-locks.js';
import { readLock } from './session-lock.js';
import { isSessionArchived, markSessionArchived } from './archived-sessions.js';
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
  /**
   * 用户主目录（`~`）。新建工作空间的缺省落点 `~/topos/<id>` 从它算。
   *
   * **测试必须显式给**：不给就取 `os.homedir()`，用例会真的在开发者的主目录下
   * 建出目录并往里写文件。这不是假设——`@topos/core` 自己推缺省落点的那一版
   * 就是这么把十二条用例弄红的。
   */
  readonly homedir?: string | undefined;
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
  /**
   * 沙箱接缝。缺省按平台自动组链（core 的 `'auto'`）。
   *
   * **测试注入的就是它**：这台机器上沙箱是可用的，于是"沙箱不可用之后会怎样"
   * 那一整条路（工具当场失败 → `never-ran` → 终止运行 → 补一句该配什么）
   * 在本机根本走不到。而那条路正是 Windows 用户实测撞上的那一条。
   */
  readonly sandbox?: SandboxSelector | undefined;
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
  skillInstall: 'TOPOS_SKILL_INSTALL',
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
  /** 本次点名的模型档案。不给即用全局默认。 */
  readonly modelProfileId?: string | undefined;
}

export type RunDriver = (host: ToposHost, submit: RunSubmit) => Promise<void>;

export class ToposHost {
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
  private readonly driver: RunDriver;
  /** 见 `HostOptions.transport`：不给即按当前模型档案现造。 */
  readonly transport: ModelTransport | undefined;
  readonly env: Readonly<Record<string, string | undefined>>;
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

  constructor(options: HostOptions) {
    this.userId = options.userId ?? DEFAULT_USER_ID;
    this.process = createProcessContext({
      home: options.home,
      ...(options.homedir === undefined ? {} : { homedir: options.homedir }),
      ...(options.sandbox === undefined ? {} : { sandbox: options.sandbox }),
    });
    this.runBudget = createRunBudget(options.maxConcurrentRuns ?? DEFAULT_MAX_CONCURRENT_RUNS);
    this.subprocessBudget = createSubprocessBudget(
      options.maxSubprocesses ?? DEFAULT_MAX_SUBPROCESSES,
    );
    this.pid = options.pid ?? process.pid;
    this.driver = options.driver ?? defaultDriver;
    this.transport = options.transport;
    this.env = options.env ?? process.env;
    this.heldLocks = new HeldLocks(this.process.docs, this.pid, this.lifecycleId);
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

  async rememberAppearance(appearance: DesktopAppearance): Promise<void> {
    writeDesktopConfig(this.process.home, { appearance });
  }

  async saveSkin(skin: StoredSkin): Promise<void> {
    writeUserSkin(this.process.home, skin);
  }

  async listSkins(): Promise<readonly StoredSkin[]> {
    return readUserSkins(this.process.home);
  }

  async removeSkin(id: string): Promise<void> {
    removeUserSkin(this.process.home, id);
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
  /**
   * 这个工作区里**用户的那些对话**。
   *
   * 子代理会话一律不列：它跑在自己的会话上（`childSessionIdOf`），而那份日志与
   * 用户的对话住在同一个 `<ws>/sessions/` 目录。不挡的话，sidecar 一重启、界面
   * 一刷新，任务列表里就多出几条裸 UUID——用户从来没开过这些对话。而且子代理标识
   * **以父标识开头**，侧栏一截断，屏幕上就是两行看着一模一样的记录。
   *
   * **两路都要挡**：盘上恢复的那一路，和内存里正跑着的那一路。只挡前者的话，
   * 正在动的那个子代理照样冒出来，而它恰恰是用户最可能看见的那一个。
   *
   * 藏起来不等于丢掉：子代理的进展以 `subagent.*` 事件回到**父会话的转录**里，
   * 那才是它该出现的地方；结论还带着 `locator` 进资料库。
   */
  async listSessions(workspaceId?: string): Promise<readonly HostSession[]> {
    const live = this.sessions.list().filter((one) => !isChildSessionId(one.sessionId));
    const target = workspaceId ?? this.selectedWorkspaceId;
    if (target === null || target === undefined) {
      return live;
    }
    const known = new Set(live.map((session) => session.sessionId));
    let workspace;
    let historical: readonly string[] = [];
    try {
      workspace = await this.workspaceOf(target);
      historical = await listSessionIds(workspace);
    } catch {
      // 工作区打不开（被删了、还没建）时只报内存那一份：一次列表失败
      // 不该让整个客户端起不来。
      return live;
    }
    const restored: HostSession[] = [];
    for (const sessionId of historical) {
      if (known.has(sessionId) || isChildSessionId(sessionId)) {
        continue;
      }
      if (await isSessionArchived(workspace, sessionId)) {
        continue;
      }
      restored.push({ sessionId, workspaceId: target, phase: 'idle' });
    }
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
      promptDirs: HOST_PROMPT_DIRS,
    });
    this.workspaces.set(workspaceId, workspace);
    return workspace;
  }

  /**
   * 这个用户**所有**工作空间里的产物。
   *
   * 单工作空间那一档（`library.search`）不动：在某个空间里干活时，看到别的空间的
   * 产物是干扰。两种需求都真实，所以由调用方说明要哪一种，而不是换掉原来的行为。
   *
   * 每条带着出处（`workspaceId`）——不带的话总览里两个同名文件没有任何办法分辨。
   */
  async searchAllArtifacts(query?: ArtifactQuery) {
    return userArtifactRowsOf(await searchUserArtifacts(this.process, this.userId, query));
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
    const target = root ?? defaultWorkspaceRoot(this.process.homedir, workspaceId);
    const workspace = await openWorkspaceContext(this.process, {
      userId: this.userId,
      workspaceId,
      ...(name === undefined ? {} : { name }),
      createIfMissing: true,
      root: target,
      promptDirs: HOST_PROMPT_DIRS,
    });
    /*
     * 目录要真的建出来：只登记一个不存在的路径，用户按界面上显示的位置去找会扑空，
     * 而 agent 第一次写文件时报出来的是一个和配置毫无关系的 IO 错误。
     *
     * **建在打开之后**：打开那一步会拒绝把日志圈进可写范围的落点（见
     * `createWorkspaceScope` 的边界校验）。反过来先建的话，一个注定被拒的路径
     * 会先在盘上留下一个空目录。
     */
    await mkdir(workspace.scope.root, { recursive: true });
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
    await this.heldLocks.acquire(id);
    const session = this.sessions.create(id, workspace);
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
  private async adoptIfOnDisk(sessionId: string, force = false): Promise<void> {
    if (!force && this.sessions.get(sessionId) !== undefined) {
      return;
    }
    const workspaceId = this.selectedWorkspaceId;
    if (workspaceId === null) {
      throw new HostError('NO_WORKSPACE', '没有选中的工作区。');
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
          throw new HostError('SESSION_NOT_FOUND', `会话 ${sessionId} 不存在。`);
        }
      }
      await this.heldLocks.acquire(sessionId, { force });
      if (this.sessions.get(sessionId) === undefined) {
        this.sessions.create(sessionId, workspaceId);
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
    this.sessions.interrupt(sessionId);
    this.sessions.remove(sessionId);
    this.dropJournal(sessionId);
    this.writeLocks.releaseAll(sessionId);
    await this.heldLocks.release(sessionId);
    if (workspaceId !== null && workspaceId !== undefined) {
      const workspace = await this.workspaceOf(workspaceId);
      if (typeof workspace.events.drop === 'function') {
        await workspace.events.drop(sessionId);
      } else {
        await markSessionArchived(workspace, sessionId);
      }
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

  interruptSession(sessionId: string): { ok: true } {
    this.sessions.interrupt(sessionId);
    return { ok: true };
  }

  async listModels() {
    const doc = await readModelDoc(this.process.docs);
    return { currentId: doc.currentId, profiles: listProfiles(doc) };
  }

  async upsertModel(profile: ModelProfile, apiKey: string | undefined) {
    const next = upsertProfile(await readModelDoc(this.process.docs), profile, apiKey);
    await writeModelDoc(this.process.docs, next);
    return { id: profile.id };
  }

  async selectModel(profileId: string) {
    const next = selectProfile(await readModelDoc(this.process.docs), profileId);
    await writeModelDoc(this.process.docs, next);
    return { currentId: next.currentId };
  }

  /**
   * 这次运行该用哪个端点。
   *
   * 点名了档案就用那个，**且不改写全局默认**：界面上那个下拉在输入框旁边，用户挑的
   * 是"这一段对话用它"，不是"从此以后都用它"。改写全局的话，他开着的另一个会话会在
   * 下一轮悄悄换掉模型，而那边界面上显示的还是原来那个。
   *
   * 点了个不存在的档案**报错，不静默退回默认**——退回的话用户会以为自己用的是乙，
   * 而账单和结果都来自甲。
   */
  async requireModel(profileId?: string) {
    const doc = await readModelDoc(this.process.docs);
    if (profileId === undefined) {
      return currentTransportParts(doc);
    }
    return currentTransportParts(selectProfile(doc, profileId));
  }

  async submit(
    sessionId: string,
    text: string,
    sandboxMode: SandboxOption,
    modelProfileId?: string,
  ): Promise<HostSession> {
    // 先解析一次：档案不存在时**在派活之前**就报错，而不是让 run 起来再炸。
    await this.requireModel(modelProfileId);
    await this.adoptIfOnDisk(sessionId);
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
    await this.driver(this, {
      sessionId,
      text,
      sandboxMode,
      ...(modelProfileId === undefined ? {} : { modelProfileId }),
    });
    return this.sessions.get(sessionId) as HostSession;
  }

  answerRequest(sessionId: string, id: string, payload: RequestAnswer): boolean {
    return this.requests.answer(sessionId, id, payload);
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
