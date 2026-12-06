/**
 * **Codex 引擎会话：每个会话一个 thread，跑在所属工作区的常驻宿主上（`codex-host.ts`）。**
 *
 * `p2-plan.md` §3.3 与用户裁决（`specs/engine/boundary.md`）：
 *
 *  - 会话键是外部任务标识（引擎会话一会话一任务）；原生 thread 标识只记在任务上，经 `turn.sessionId`
 *    带进来（§3.6），这里只记「这个 thread 此刻加载在哪一代上」。
 *  - 同一代上已加载的 thread 直接 `turn/start`；没加载（新代、空闲回收后、档位变了）才
 *    `thread/resume`，并且**只发这一句**——退役时结果未知的输入、命令与审批答复一律不重发。
 *  - 档位、模型、执行目录变了：同一进程上 `thread/unsubscribe` 后带新参数 `thread/resume`，不动进程。
 *  - 中断只打 thread：`turn/interrupt`，**不停进程**；程序迟迟不交回终态就本地按取消结算，同一 thread
 *    的下一句先等那一轮的迟到终态，等不到就退订后续接。
 *  - 原生会话无法续接且调用方能重建上下文时，沿用重建上下文新建 thread（`codex-session.ts`）。
 *
 * 字段出处：`turn/start` 必填 `threadId`、`input`（`v2/TurnStartParams.json`:749/687/767），`effort`:676；
 * `turn/interrupt` 必填 `threadId`、`turnId`（`v2/TurnInterruptParams.json`:4/7/11）；`thread/unsubscribe`
 * 必填 `threadId`（`v2/ThreadUnsubscribeParams.json`），应答 `status`（`ThreadUnsubscribeResponse.json`）。
 */
import type {
  ProcessSupervisor,
  ProviderPermissionPort,
  ProviderResult,
  ProviderToolDescriptor,
  ProviderTurn,
} from '../ports.js';
import {
  CodexHost,
  type CodexAccountObserver,
  type CodexActiveTurn,
  type CodexGeneration,
  type CodexServerRequestHandler,
  type CodexThreadRoute,
  type HostTimers,
} from './codex-host.js';
import { CodexEvents } from './codex-events.js';
import type { CodexRequest } from './codex-models.js';
import { codexAsksHost, codexThreadParams, defaultEffortOf, settleCodex } from './codex-params.js';
import { CodexExecutions, codexServerRequests } from './codex-permission.js';
import { prepareCodexSession } from './codex-session.js';
import {
  maskedObservation,
  type CodexBridgeSession,
  type CodexToolBridge,
} from './codex-tool-bridge.js';
import { errorText, EventDelivery, record } from './shared.js';
import {
  bridgedToolsOf,
  noteCancelled,
  toolSetDigest,
  turnToolDescriptors,
} from './tool-bridge.js';

export { CODEX_HOST_IDLE_MS, type CodexServerRequest } from './codex-host.js';

/** 中断后等程序交回本轮终态的上限。 */
const INTERRUPT_SETTLE_MS = 5_000;
/** 下一句到来时，被中断那一轮的迟到终态最多再等这么久；仍不回就退订后续接。 */
const STALE_DRAIN_MS = 30_000;

export interface CodexHostsOptions {
  readonly supervisor: ProcessSupervisor;
  readonly env: Readonly<Record<string, string>>;
  readonly timers?: HostTimers;
  /** 原生请求处理器；缺省是 P3-C 的审批映射（越界询问档经宿主出卡，其余按协议拒绝）。 */
  readonly serverRequests?: CodexServerRequestHandler;
  readonly requestTimeoutMs?: number;
  /** 账号级推送（额度更新）与进程代退役交给它（P2-9）；缺省不观察。 */
  readonly account?: CodexAccountObserver;
  /**
   * 本机工具桥（`codex-tool-bridge.ts`）。由引擎运行时建与收，这里只登记与注销各会话；不给即
   * 不向程序挂工具服务。
   */
  readonly toolBridge?: CodexToolBridge;
}

/** 这一轮挂给程序的工具：工具表，以及（挂了才有的）会话在桥上的登记与端口按取消结算的调用。 */
interface TurnTools {
  readonly descriptors: readonly ProviderToolDescriptor[];
  readonly session?: CodexBridgeSession;
  readonly cancelled?: ReadonlySet<string>;
}

const NO_TURN_TOOLS: TurnTools = { descriptors: [] };

export const unrefTimers: HostTimers = {
  setTimeout(run, delay) {
    const handle = setTimeout(run, delay);
    handle.unref?.();
    return handle;
  },
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

interface Drain {
  readonly turnId: string;
  readonly done: Promise<void>;
  resolve(): void;
}

function drainOf(turnId: string): Drain {
  let resolve!: () => void;
  const done = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { turnId, done, resolve };
}

/**
 * 插话（U08）：这一轮在跑期间把用户插的那一句经 `turn/steer` 交给同一轮（`v2/TurnSteerParams.json`
 * 必填 `threadId`、`expectedTurnId`、`input`；codex-cli 0.171.0 生成的协议里有这个方法）。轮次标识
 * 对不上或程序不认这个方法即应答报错，由调用方按不收处理、退回排队。返回解绑函数。
 */
function bindCodexSteer(
  host: CodexHost,
  generation: CodexGeneration,
  threadId: string,
  turn: ProviderTurn,
  events: CodexEvents,
): () => void {
  return (
    turn.steer?.bind(async (text) => {
      const expectedTurnId = events.turnId;
      if (expectedTurnId === undefined || events.finished || turn.signal.aborted) {
        return false;
      }
      await host.request(generation, 'turn/steer', {
        threadId,
        expectedTurnId,
        input: [{ type: 'text', text }],
      });
      return true;
    }) ?? (() => undefined)
  );
}

/** 一个会话的 thread 在某一代上的加载状态，同时是宿主路由表里的那条路由。 */
class HostedThread implements CodexThreadRoute {
  public events: CodexEvents | undefined;
  /** 在跑那一轮带来的申请端口（P3-C 经宿主交给原生请求处理器）。 */
  public permission: ProviderPermissionPort | undefined;
  public stale: Drain | undefined;
  public loaded = true;

  public constructor(
    public readonly key: string,
    public readonly host: CodexHost,
    public readonly generation: number,
    public readonly threadId: string,
    public readonly config: string,
    private readonly executions: CodexExecutions,
    private readonly toolBridge: CodexToolBridge | undefined,
  ) {}

  public notify(method: string, params: Record<string, unknown>): void {
    this.executions.observe(this.generation, this.threadId, method, params);
    const turnId = params.turnId ?? record(params.turn).id;
    const stale = this.stale;
    if (stale !== undefined && turnId === stale.turnId) {
      if (method === 'turn/completed') {
        this.stale = undefined;
        stale.resolve();
      }
      return;
    }
    this.events?.receive(method, params);
  }

  public activeTurn(): CodexActiveTurn | undefined {
    const events = this.events;
    const turnId = events !== undefined && !events.finished ? events.turnId : undefined;
    return turnId === undefined ? undefined : { turnId, permission: this.permission };
  }

  /** 所在的一代退役：在跑轮次按「结果未知」失败；thread 视为未加载，下一句续接。 */
  public retired(error: Error): void {
    this.loaded = false;
    this.executions.forget(this.generation, this.threadId);
    // 连它的进程没了：桥上的登记注销，下一句续接时重新登记。
    this.toolBridge?.release(this.key);
    const events = this.events;
    if (events !== undefined && !events.finished) {
      events.error ??= error.message;
      events.finish('failed');
    }
    this.stale?.resolve();
    this.stale = undefined;
  }
}

/**
 * 线程配置指纹：发给程序的线程参数，加这一轮的工具集摘要。工具集不在线程参数里（程序连上工具
 * 服务后自己列），但它变了就得让程序重新连一次、重新列一次，所以也算进指纹。只在内存里比较，
 * 不落日志——里面有工具服务的令牌。
 */
function configOf(params: Record<string, unknown>, tools: TurnTools): string {
  return JSON.stringify([
    params,
    tools.session === undefined ? null : toolSetDigest(tools.descriptors),
  ]);
}

/** 一个用户的全部 Codex 常驻宿主（每工作区一个）与各会话的 thread。 */
export class CodexHosts {
  private readonly hosts = new Map<string, CodexHost>();
  private readonly threads = new Map<string, HostedThread>();
  private readonly timers: HostTimers;
  private readonly executions = new CodexExecutions();

  public constructor(private readonly options: CodexHostsOptions) {
    this.timers = options.timers ?? unrefTimers;
  }

  public async run(turn: ProviderTurn): Promise<ProviderResult> {
    if (turn.signal.aborted) {
      return { status: 'cancelled' };
    }
    const host = this.hostOf(turn);
    const release = host.lease();
    try {
      return await this.runOn(host, turn);
    } finally {
      release();
    }
  }

  /**
   * 该用户任一可用常驻进程上的模型目录（每代只读一次）；没有可用进程即缺席——不为列模型起常驻进程。
   */
  public async models(): Promise<readonly Record<string, unknown>[] | undefined> {
    for (const host of this.hosts.values()) {
      const generation = host.ready;
      if (generation === undefined) {
        continue;
      }
      const release = host.lease();
      try {
        return await host.models(generation);
      } catch {
        continue;
      } finally {
        release();
      }
    }
    return undefined;
  }

  /**
   * 在该用户任一可用常驻进程上做一次读取（P2-9 额度），交回结果与产生它的那一代；没有可用进程即
   * 缺席——不为读取起常驻进程。**不占用**：读额度不算使用，不推迟空闲回收；读到一半进程被回收，
   * 请求失败原样抛出。
   */
  public async onReadyHost<T>(
    read: (request: CodexRequest) => Promise<T>,
  ): Promise<{ readonly value: T; readonly origin: object } | undefined> {
    for (const host of this.hosts.values()) {
      const generation = host.ready;
      if (generation !== undefined) {
        const value = await read((method, params) => host.request(generation, method, params));
        return { value, origin: generation };
      }
    }
    return undefined;
  }

  public async dispose(): Promise<void> {
    const hosts = [...this.hosts.values()];
    this.hosts.clear();
    for (const key of this.threads.keys()) {
      this.options.toolBridge?.release(key);
    }
    this.threads.clear();
    await Promise.allSettled(hosts.map((host) => host.dispose()));
  }

  private hostOf(turn: ProviderTurn): CodexHost {
    const key = JSON.stringify([turn.profile.command, turn.cwd]);
    let host = this.hosts.get(key);
    if (host === undefined) {
      host = new CodexHost({
        supervisor: this.options.supervisor,
        env: this.options.env,
        command: turn.profile.command,
        cwd: turn.cwd,
        timers: this.timers,
        serverRequests: this.options.serverRequests ?? codexServerRequests(this.executions),
        requestTimeoutMs: this.options.requestTimeoutMs,
        account: this.options.account,
      });
      this.hosts.set(key, host);
    }
    return host;
  }

  private async runOn(host: CodexHost, turn: ProviderTurn): Promise<ProviderResult> {
    // 启动失败（含平台拒绝码）原样抛出，由任务执行分类，与每轮进程那条路一致。
    const generation = await host.open();
    // 程序自己的错误文字可能带着工具桥的完整地址：进观察事件与失败详情之前先把路径段打码。
    const masked = (text: string): string => this.options.toolBridge?.masked(text) ?? text;
    const delivery = new EventDelivery({
      ...turn,
      emit: (event) => turn.emit(maskedObservation(event, masked)),
    });
    const tools = await this.mount(turn);
    const events = new CodexEvents(delivery, bridgedToolsOf(tools.descriptors), tools.cancelled);
    let thread: HostedThread | undefined;
    let status: ProviderResult['status'] = 'failed';
    try {
      const acquired = await this.acquire(host, generation, turn, events, tools);
      thread = acquired.thread;
      thread.events = events;
      const active = thread;
      tools.session?.thread(active.threadId, () => active.activeTurn()?.turnId);
      // 只有越界询问档才经宿主出卡；自动档审查器是否会把请求交给人待 12-03 实测（`slices/p3-e.md` §3），
      // 此前一律按协议拒绝。
      thread.permission = codexAsksHost(turn) ? turn.permission : undefined;
      status = await this.drive(host, generation, thread, turn, events, acquired.continuity);
    } catch (error) {
      events.error ??= errorText(error);
    } finally {
      // 轮次结束时程序不撤回仍在途的工具调用：这里中止，免得它挂到工具超时。
      tools.session?.abortCalls();
      if (thread?.events === events) {
        thread.events = undefined;
        thread.permission = undefined;
      }
      if (thread === undefined) {
        // 线程没建成（或退订后没续上）：登记不留着。
        this.options.toolBridge?.release(turn.sessionKey ?? '');
      }
    }
    if (turn.signal.aborted) {
      status = 'cancelled';
    } else if (events.error !== undefined) {
      status = 'failed';
    }
    events.error = events.error === undefined ? undefined : masked(events.error);
    return settleCodex(delivery, events, status, masked(generation.diagnostics));
  }

  /**
   * 这一轮挂不挂工具服务。有端口且工具表非空才挂：在桥上登记这条会话（同一条会话地址与令牌不变），
   * 并把**这一轮**的端口换上去。没有端口、工具表为空、取清单被拒、桥不可用，都按不挂处理，这一轮
   * 照常进行，此前的登记注销。
   */
  private async mount(turn: ProviderTurn): Promise<TurnTools> {
    const bridge = this.options.toolBridge;
    const port = turn.tools;
    const key = turn.sessionKey ?? '';
    const descriptors = bridge === undefined ? [] : await turnToolDescriptors(turn);
    if (bridge === undefined || port === undefined || descriptors.length === 0) {
      bridge?.release(key);
      return NO_TURN_TOOLS;
    }
    try {
      const session = await bridge.register(key);
      const cancelled = new Set<string>();
      session.turn(noteCancelled(port, cancelled), descriptors);
      return { descriptors, session, cancelled };
    } catch {
      return NO_TURN_TOOLS;
    }
  }

  /** 取这个会话在本代上已加载的 thread；没有就续接（或新建），并登记到宿主路由表。 */
  private async acquire(
    host: CodexHost,
    generation: CodexGeneration,
    turn: ProviderTurn,
    events: CodexEvents,
    tools: TurnTools,
  ) {
    const key = turn.sessionKey ?? '';
    const params = codexThreadParams(turn, tools.session);
    const config = configOf(params, tools);
    const loaded = await this.loadedThread(key, host, generation, turn, config);
    if (loaded !== undefined) {
      events.threadId = loaded.threadId;
      await turn.emit({ kind: 'session', sessionId: loaded.threadId });
      return { thread: loaded, continuity: 'resumed' as const };
    }
    const { response, continuity } = await prepareCodexSession(
      (method, body) => host.request(generation, method, body),
      turn,
      params,
    );
    const id = record(response.thread).id;
    if (typeof id !== 'string') {
      throw new Error('外部程序返回了无效或不匹配的线程标识。');
    }
    const thread = new HostedThread(
      key,
      host,
      generation.number,
      id,
      config,
      this.executions,
      this.options.toolBridge,
    );
    this.threads.set(key, thread);
    host.attach(generation, id, thread);
    events.threadId = id;
    if (typeof response.model === 'string') {
      await turn.emit({
        kind: 'observation',
        data: { type: 'provider-model', model: response.model },
      });
    }
    await turn.emit({ kind: 'session', sessionId: id });
    return { thread, continuity };
  }

  /** 仍可直接用的已加载 thread；配置变了、迟到终态等不到的先退订，交给续接。 */
  private async loadedThread(
    key: string,
    host: CodexHost,
    generation: CodexGeneration,
    turn: ProviderTurn,
    config: string,
  ): Promise<HostedThread | undefined> {
    const thread = this.threads.get(key);
    if (
      thread === undefined ||
      !thread.loaded ||
      thread.host !== host ||
      thread.generation !== generation.number ||
      (turn.sessionId !== undefined && turn.sessionId !== thread.threadId)
    ) {
      return undefined;
    }
    const drained = thread.stale === undefined || (await this.drained(thread.stale));
    if (drained && thread.config === config) {
      return thread;
    }
    await this.unsubscribe(thread, generation);
    return undefined;
  }

  private async unsubscribe(thread: HostedThread, generation: CodexGeneration): Promise<void> {
    thread.loaded = false;
    thread.host.detach(thread.threadId, thread);
    if (this.threads.get(thread.key) === thread) {
      this.threads.delete(thread.key);
    }
    await thread.host
      .request(generation, 'thread/unsubscribe', { threadId: thread.threadId })
      .catch(() => undefined);
  }

  /** 发这一句并等本轮终态；停止只发 `turn/interrupt`。 */
  private async drive(
    host: CodexHost,
    generation: CodexGeneration,
    thread: HostedThread,
    turn: ProviderTurn,
    events: CodexEvents,
    continuity: 'fresh' | 'resumed',
  ): Promise<ProviderResult['status']> {
    const cancel = (): void => this.interrupt(host, generation, thread, events);
    turn.signal.addEventListener('abort', cancel, { once: true });
    try {
      const prompt = turn.preparePrompt
        ? await turn.preparePrompt({ continuity, sessionId: thread.threadId })
        : turn.prompt;
      // **档案上写了就用档案的**：那是用户自己选的；没写才回退到这个模型的默认推理档。
      const effort =
        turn.profile.effort ??
        (turn.profile.model === undefined
          ? undefined
          : defaultEffortOf(await host.models(generation), turn.profile.model));
      if (turn.signal.aborted) {
        return 'cancelled';
      }
      events.start();
      const response = await host.request(generation, 'turn/start', {
        threadId: thread.threadId,
        input: [{ type: 'text', text: prompt }],
        ...(effort === undefined ? {} : { effort }),
      });
      const turnId = record(response.turn).id;
      if (typeof turnId === 'string' && events.turnId === undefined) {
        events.turnId = turnId;
      }
      if (turn.signal.aborted) {
        cancel();
      }
      const unbind = bindCodexSteer(host, generation, thread.threadId, turn, events);
      try {
        return await events.completed;
      } finally {
        unbind();
      }
    } finally {
      turn.signal.removeEventListener('abort', cancel);
    }
  }

  /** 只打本轮：不停进程。程序迟迟不交回终态就本地结算，迟到终态交给 `stale` 吞掉。 */
  private interrupt(
    host: CodexHost,
    generation: CodexGeneration,
    thread: HostedThread,
    events: CodexEvents,
  ): void {
    const turnId = events.turnId;
    if (turnId === undefined) {
      // `turn/start` 还没应答：本地先结算，应答到达后由 `drive` 补发中断。
      events.finish('cancelled');
      return;
    }
    void host
      .request(generation, 'turn/interrupt', { threadId: thread.threadId, turnId })
      .catch(() => undefined);
    if (events.finished) {
      thread.stale ??= drainOf(turnId);
      return;
    }
    const timer = this.timers.setTimeout(() => {
      if (!events.finished) {
        thread.stale ??= drainOf(turnId);
        events.finish('cancelled');
      }
    }, INTERRUPT_SETTLE_MS);
    void events.completed.then(() => this.timers.clearTimeout(timer));
  }

  private drained(stale: Drain): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = this.timers.setTimeout(() => resolve(false), STALE_DRAIN_MS);
      void stale.done.then(() => {
        this.timers.clearTimeout(timer);
        resolve(true);
      });
    });
  }
}
