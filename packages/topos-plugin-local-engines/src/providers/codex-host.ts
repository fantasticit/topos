/**
 * **Codex 常驻宿主：一个用户 × 一个工作区一份 `codex app-server`，按「代」管理进程。**
 *
 * `p2-plan.md` §3.3 的状态机与用户裁决（`specs/engine/boundary.md`「P1/P2 取舍」：Codex 每工作区一个
 * 常驻进程、空闲 10 分钟关闭、下次输入续接）：
 *
 *  - 未启动 → 启动中：首个需要它的轮次懒启动，经平台进程监督（`ProcessSupervisor`，运行请求、工作区
 *    为启动目录）起 `app-server`，握手 `initialize` + `initialized` 每代只做一次。
 *  - 可用：代号 `g` 递增；thread 路由表按 `threadId` 记下所属的代，**回调先比对代号**，旧代迟到的
 *    通知与请求一律不进新代。
 *  - 退役（只进入一次）：进程退出、输出解析失败、写入失败、连续 {@link UNRESPONSIVE_TIMEOUTS} 个请求
 *    超时、空闲到点、收场。挂起请求一次性结算，挂在本代的 thread 各结算一次（在跑轮次按「结果未知」
 *    失败），在途原生请求中止且**不回复**，然后停进程树。不自动重启：下一个请求才起新代。
 *  - **不重放**：新代只对需要的 thread `thread/resume`，再发新的输入（`codex-thread.ts`）。
 *
 * 字段出处（`research/codex-schema`）：`initialize` 见 `codex-params.ts`；服务端请求方法表
 * `ServerRequest.json`:1399–1569；`serverRequest/resolved` 的 `requestId`/`threadId`
 * （`ServerNotification.json`:3227–3236，方法 :6668）。
 */
import { JsonLines } from '../json-lines.js';
import type { DuplexProcess, ProcessSupervisor, ProviderPermissionPort } from '../ports.js';
import { readCodexModels } from './codex-models.js';
import { CODEX_INITIALIZE } from './codex-params.js';
import { JsonRpc, protocolAnswer, type RequestId, type ServerAnswer } from './json-rpc.js';
import { errorText, providerEnvironment } from './shared.js';

/** 空闲多久关闭常驻进程（用户裁决）；内部策略，不是产品承诺。 */
export const CODEX_HOST_IDLE_MS = 10 * 60_000;
/** 连续这么多个请求超时即判宿主无响应——会波及同进程的其他会话，所以阈值保守。 */
const UNRESPONSIVE_TIMEOUTS = 2;
const REQUEST_TIMEOUT_MS = 30_000;
const DIAGNOSTICS_LIMIT = 8192;

export interface HostTimers {
  setTimeout(run: () => void, delay: number): unknown;
  clearTimeout(handle: unknown): void;
}

/**
 * 交给 P3-C 的原生请求：已核对属于**本代**、已登记的 thread、且是该 thread **当前轮次**。`signal` 在
 * 原生先行结算（`serverRequest/resolved`）或进程退役时中止，中止后答复一律不发。
 */
export interface CodexServerRequest {
  readonly generation: number;
  readonly id: RequestId;
  readonly method: string;
  readonly params: Record<string, unknown>;
  readonly threadId: string;
  readonly turnId: string;
  /** 本宿主的启动目录（工作区根）：原生请求不带运行目录时的兜底。 */
  readonly cwd: string;
  /** 该轮次带来的申请端口（只有越界询问档、认领的引擎会话才有）；P3-C 经它出卡。 */
  readonly permission?: ProviderPermissionPort | undefined;
  readonly signal: AbortSignal;
}

export type CodexServerRequestHandler = (request: CodexServerRequest) => Promise<ServerAnswer>;

/** 只按协议拒绝的处理器（P1「越界一律拒」）；缺省处理器是 P3-C 的审批映射（`codex-permission.ts`）。 */
export const declineServerRequest: CodexServerRequestHandler = async (request) =>
  protocolAnswer(request.method);

/** 正在跑的那一轮：轮次标识与它的申请端口。 */
export interface CodexActiveTurn {
  readonly turnId: string;
  readonly permission?: ProviderPermissionPort | undefined;
}

/** 一个 thread 在某一代上的路由：通知、当前轮次、退役结算。 */
export interface CodexThreadRoute {
  notify(method: string, params: Record<string, unknown>): void;
  activeTurn(): CodexActiveTurn | undefined;
  retired(error: Error): void;
}

export interface CodexGeneration {
  readonly number: number;
  /** 本代进程错误输出的尾部，失败详情用。 */
  readonly diagnostics: string;
}

interface Generation extends CodexGeneration {
  readonly rpc: JsonRpc;
  child: DuplexProcess | undefined;
  diagnostics: string;
  retired: Error | undefined;
  timeouts: number;
  models: Promise<readonly Record<string, unknown>[]> | undefined;
  /** 交给处理器、尚未答复的原生请求。 */
  readonly pending: Map<RequestId, AbortController>;
  /** 已受理过的原生请求标识：每条至多答复一次。 */
  readonly answered: Set<RequestId>;
}

/**
 * 账号级（不带 `threadId`）的推送交给谁（P2-9 额度）。`origin` 是产生它的那一代，身份比较用：
 * 退役通知让由这一代读来或更新过的快照转「尚未更新」。
 */
export interface CodexAccountObserver {
  /** `account/rateLimits/updated`（`ServerNotification.json`:6773）的 `params`，原样交出。 */
  rateLimits(origin: object, params: Record<string, unknown>): void;
  retired(origin: object): void;
}

export interface CodexHostOptions {
  readonly supervisor: ProcessSupervisor;
  readonly env: Readonly<Record<string, string>>;
  readonly command: string;
  readonly cwd: string;
  readonly timers: HostTimers;
  readonly serverRequests: CodexServerRequestHandler;
  readonly requestTimeoutMs?: number | undefined;
  readonly account?: CodexAccountObserver | undefined;
}

export class CodexHost {
  private current: Generation | undefined;
  private starting: Promise<Generation> | undefined;
  private count = 0;
  private leases = 0;
  private idle: unknown;
  /** threadId → 所属代与路由。 */
  private readonly routes = new Map<
    string,
    { readonly generation: number; readonly route: CodexThreadRoute }
  >();
  private readonly stopping = new Set<Promise<void>>();

  public constructor(private readonly options: CodexHostOptions) {}

  /** 当前可用的一代；没有即缺席（不为它起进程）。 */
  public get ready(): CodexGeneration | undefined {
    return this.current;
  }

  /** 取可用的一代，没有就起新一代。启动失败（含平台拒绝）原样抛出。 */
  public open(): Promise<CodexGeneration> {
    if (this.current !== undefined) {
      return Promise.resolve(this.current);
    }
    this.starting ??= this.start().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  /** 占用：占用期间不做空闲回收；全部释放后重新计时。 */
  public lease(): () => void {
    this.leases += 1;
    this.disarm();
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.leases -= 1;
        this.arm();
      }
    };
  }

  public attach(generation: CodexGeneration, threadId: string, route: CodexThreadRoute): void {
    this.routes.set(threadId, { generation: generation.number, route });
  }

  public detach(threadId: string, route: CodexThreadRoute): void {
    if (this.routes.get(threadId)?.route === route) {
      this.routes.delete(threadId);
    }
  }

  /** 在某一代上发请求：连续超时与写入失败都会让这一代退役。 */
  public async request(
    generation: CodexGeneration,
    method: string,
    params: Record<string, unknown>,
    timeoutMs = this.options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS,
  ): Promise<Record<string, unknown>> {
    const own = generation as Generation;
    if (own.retired !== undefined) {
      throw own.retired;
    }
    try {
      const response = await own.rpc.request(method, params, timeoutMs);
      own.timeouts = 0;
      return response;
    } catch (error) {
      this.judge(own, error);
      throw error;
    }
  }

  /** 本代的模型目录，每代只读一次（`model/list` 翻页）。 */
  public models(generation: CodexGeneration): Promise<readonly Record<string, unknown>[]> {
    const own = generation as Generation;
    own.models ??= readCodexModels((method, params) => this.request(own, method, params)).catch(
      (error: unknown) => {
        own.models = undefined;
        throw error;
      },
    );
    return own.models;
  }

  /** 收场：退役当前一代并等进程树停下。 */
  public async dispose(): Promise<void> {
    this.disarm();
    const starting = this.starting;
    if (starting !== undefined) {
      await starting.catch(() => undefined);
    }
    if (this.current !== undefined) {
      this.retire(this.current, new Error('外部轮次已结束。'));
    }
    await Promise.allSettled([...this.stopping]);
  }

  private async start(): Promise<Generation> {
    const generation: Generation = {
      number: (this.count += 1),
      rpc: new JsonRpc(
        (method, params) => this.route(generation, method, params),
        (method, params, id) => this.serve(generation, method, params, id),
      ),
      child: undefined,
      diagnostics: '',
      retired: undefined,
      timeouts: 0,
      models: undefined,
      pending: new Map(),
      answered: new Set(),
    };
    const parser = new JsonLines((raw) => generation.rpc.receive(raw));
    const decoder = new TextDecoder();
    const child = await this.options.supervisor.launch({
      command: this.options.command,
      // stdio 是 app-server 的跨版本缺省；不依赖较新版本才公开的 `--listen` 参数。
      args: ['app-server'],
      cwd: this.options.cwd,
      env: providerEnvironment(this.options.env),
      stdout: (bytes) => {
        try {
          parser.push(bytes);
        } catch (error) {
          this.retire(generation, new Error(errorText(error)));
        }
      },
      stderr: (bytes) => {
        const text = decoder.decode(bytes, { stream: true });
        generation.diagnostics = `${generation.diagnostics}${text}`.slice(-DIAGNOSTICS_LIMIT);
      },
    });
    generation.child = child;
    generation.rpc.child = child;
    void child.exited.then((exit) =>
      this.retire(
        generation,
        new Error(
          exit.error ??
            (generation.diagnostics.trim() || `外部程序在轮次结束前退出（${String(exit.code)}）。`),
        ),
      ),
    );
    await this.handshake(generation);
    if (generation.retired !== undefined) {
      throw generation.retired;
    }
    this.current = generation;
    this.arm();
    return generation;
  }

  private async handshake(generation: Generation): Promise<void> {
    try {
      if (generation.retired !== undefined) {
        throw generation.retired;
      }
      await this.request(generation, 'initialize', { ...CODEX_INITIALIZE });
      await generation.rpc.notification('initialized');
    } catch (error) {
      this.retire(generation, error instanceof Error ? error : new Error(errorText(error)));
      throw error;
    }
  }

  /** 失败归类：超时计数，写入失败（没有协议错误码、也不是超时）即退役。 */
  private judge(generation: Generation, error: unknown): void {
    const failure = error as { timedOut?: unknown; rpcCode?: unknown } | null;
    if (failure?.timedOut === true) {
      generation.timeouts += 1;
      if (generation.timeouts >= UNRESPONSIVE_TIMEOUTS) {
        this.retire(generation, error as Error);
      }
    } else if (failure?.rpcCode === undefined && generation.retired === undefined) {
      this.retire(generation, error instanceof Error ? error : new Error(errorText(error)));
    }
  }

  /** 只认**本代**登记的 thread；旧代、已退役的一律缺席。 */
  private routeOf(generation: Generation, threadId: unknown): CodexThreadRoute | undefined {
    if (generation.retired !== undefined || typeof threadId !== 'string') {
      return undefined;
    }
    const entry = this.routes.get(threadId);
    return entry?.generation === generation.number ? entry.route : undefined;
  }

  private route(generation: Generation, method: string, params: Record<string, unknown>): void {
    if (method === 'serverRequest/resolved') {
      const id = params.requestId;
      if (typeof id === 'string' || typeof id === 'number') {
        generation.pending.get(id)?.abort();
      }
      return;
    }
    if (params.threadId === undefined) {
      // 账号级推送：只认额度更新，且只认还在用的这一代。
      if (method === 'account/rateLimits/updated' && generation.retired === undefined) {
        this.options.account?.rateLimits(generation, params);
      }
      return;
    }
    this.routeOf(generation, params.threadId)?.notify(method, params);
  }

  private async serve(
    generation: Generation,
    method: string,
    params: Record<string, unknown>,
    id: RequestId,
  ): Promise<ServerAnswer> {
    if (generation.retired !== undefined || generation.answered.has(id)) {
      return undefined;
    }
    generation.answered.add(id);
    const active = this.routeOf(generation, params.threadId)?.activeTurn();
    const turnId = params.turnId;
    // 未知 thread、非当前轮次：不进处理器，按协议拒绝（不去中断一个无法归属的回合）。
    if (active === undefined || typeof turnId !== 'string' || active.turnId !== turnId) {
      return protocolAnswer(method);
    }
    const controller = new AbortController();
    generation.pending.set(id, controller);
    try {
      const answer = await this.options.serverRequests({
        generation: generation.number,
        id,
        method,
        params,
        threadId: String(params.threadId),
        turnId,
        cwd: this.options.cwd,
        permission: active.permission,
        signal: controller.signal,
      });
      return controller.signal.aborted ? undefined : answer;
    } catch {
      return controller.signal.aborted ? undefined : protocolAnswer(method);
    } finally {
      generation.pending.delete(id);
    }
  }

  /** 退役只进入一次：结算挂起请求、中止原生请求、结算本代的 thread，再停进程树。 */
  private retire(generation: Generation, error: Error): void {
    if (generation.retired !== undefined) {
      return;
    }
    generation.retired = error;
    if (this.current === generation) {
      this.current = undefined;
      this.disarm();
    }
    generation.rpc.close(error);
    for (const controller of generation.pending.values()) {
      controller.abort();
    }
    generation.pending.clear();
    this.options.account?.retired(generation);
    for (const [threadId, entry] of [...this.routes]) {
      if (entry.generation === generation.number) {
        this.routes.delete(threadId);
        entry.route.retired(error);
      }
    }
    const child = generation.child;
    if (child !== undefined) {
      const stopping = child.stop().catch(() => undefined);
      this.stopping.add(stopping);
      void stopping.finally(() => this.stopping.delete(stopping));
    }
  }

  private arm(): void {
    if (this.leases > 0 || this.current === undefined || this.idle !== undefined) {
      return;
    }
    this.idle = this.options.timers.setTimeout(() => {
      this.idle = undefined;
      if (this.leases === 0 && this.current !== undefined) {
        this.retire(this.current, new Error('外部轮次已结束。'));
      }
    }, CODEX_HOST_IDLE_MS);
  }

  private disarm(): void {
    if (this.idle !== undefined) {
      this.options.timers.clearTimeout(this.idle);
      this.idle = undefined;
    }
  }
}
