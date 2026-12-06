/**
 * **Claude Code 引擎会话：每会话一个持久 SDK Query（流式输入）。**
 *
 * `p2-plan.md` §3.3「Claude 每会话持久 Query」与用户补充裁决（`specs/engine/boundary.md`）：
 *
 *  - 会话键是外部任务标识（引擎会话一会话一任务）；原生会话标识只记在任务上，轮次经 `turn.sessionId`
 *    带进来——这里不存第二份（§3.6）。
 *  - 每一句只往持久输入里推**这一句**；回合以 `result` 消息结算。进程只经同步启动桥由平台监督启动
 *    （`claude-spawn.ts`），`pathToClaudeCodeExecutable` 只给命令名，不回落到 SDK 自带启动。
 *  - 中断：`query.interrupt()`，**不停进程**；程序迟迟不交回终态就本地按取消结算，迟到的消息丢到
 *    下一个 `result` 为止，下一句来时仍未交回才重建（这时才停进程）。
 *  - 进程意外退出：当前回合按「结果未知」失败；下一句新建 Query 并 `resume`，已发出的输入不重放。
 *    原生会话无法续接（新进程一条消息都没给就退出）且调用方能重建上下文时，沿用重建上下文新建原生
 *    会话（与 Codex `codex-session.ts` 同一条件与观察）。
 *  - 档位、模型、思考档位、执行目录变了：带 `resume` 换一个新进程。不用 `setPermissionMode` 原地升档，
 *    因为升到「完全放行」要求启动时就带跳过权限的开关，那会让较低档的进程也具备放开的能力。
 *  - 空闲 {@link CLAUDE_SESSION_IDLE_MS} 关闭进程，下一句透明 `resume`（用户裁决：10 分钟）。
 */
import type {
  CanUseTool,
  Options,
  PermissionResult,
  Query,
  SDKUserMessage,
  SpawnedProcess,
  SpawnOptions,
} from '@anthropic-ai/claude-agent-sdk';

import type {
  ProcessSupervisor,
  ProviderResult,
  ProviderToolDescriptor,
  ProviderTurn,
} from '../ports.js';
import type { ClaudeQueryObserver } from '../quota/claude-quota.js';
import { claudePermission } from './arguments.js';
import { claudeFallbackFailure, ClaudeEvents, settleClaude } from './claude-events.js';
import { deferred, InputQueue, type Deferred } from './claude-input.js';
import { askClaudePermission, claudeAsksHost, ClaudeExecutions } from './claude-permission.js';
import { spawnSupervisedClaude, type SupervisedClaude } from './claude-spawn.js';
import {
  ClaudeTaskOutput,
  type TaskOutputChannel,
  type TaskOutputTimers,
} from './claude-task-output.js';
import { claudeToolBridge, type ClaudeToolBridge } from './claude-tools.js';
import { failureDetail } from './provider-error.js';
import { errorText, EventDelivery, providerEnvironment, record } from './shared.js';
import {
  bridgedToolsOf,
  noteCancelled,
  TOOL_BRIDGE_SERVER,
  toolSetDigest,
  turnToolDescriptors,
} from './tool-bridge.js';

/** 空闲多久关闭常驻进程（用户裁决）；内部策略，不是产品承诺。 */
export const CLAUDE_SESSION_IDLE_MS = 10 * 60_000;
/** 中断后等程序交回本轮终态的上限。 */
const INTERRUPT_SETTLE_MS = 5_000;
/** 下一句到来时，被中断那一轮的迟到终态最多再等这么久；仍不回就重建。 */
const STALE_DRAIN_MS = 30_000;
const DIAGNOSTICS_LIMIT = 8192;

export interface ClaudeSessionsOptions {
  readonly supervisor: ProcessSupervisor;
  readonly env: Readonly<Record<string, string>>;
  readonly timers?: TaskOutputTimers;
  /** 额度（P2-10）：活动会话的 Query 开关与消息，用于在它上面读用量、按限流事件重读。 */
  readonly observer?: ClaudeQueryObserver;
}

const unrefTimers: TaskOutputTimers = {
  setTimeout(run, delay) {
    const handle = setTimeout(run, delay);
    handle.unref?.();
    return handle;
  },
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

interface ActiveTurn {
  readonly delivery: EventDelivery;
  readonly events: ClaudeEvents;
  readonly output: ClaudeTaskOutput;
  readonly finished: Deferred;
  /** 本轮的权限申请端口；原生询问只在有在跑的轮次时经它出卡。 */
  readonly permission: ProviderTurn['permission'];
  /** 本轮从程序收到的消息数；续接失败的判据是「一条都没有」。 */
  messages: number;
  resultSeen: boolean;
  parseError?: string;
  /** 这一轮里插进去的句数（U08）；有插话时中间那几个 `result` 不结算本轮。 */
  steered: number;
}

interface LiveSession {
  readonly key: string;
  readonly config: string;
  /** 本插件给这个进程编的代号（每开一个加一）；原生询问的关联键带上它。 */
  readonly generation: number;
  readonly cwd: string;
  readonly executions: ClaudeExecutions;
  readonly input: InputQueue;
  readonly spawned: SupervisedClaude[];
  readonly channel: TaskOutputChannel;
  /** 挂给这个进程的工具服务；建会话时没有可桥接的工具即没有。 */
  readonly bridge: ClaudeToolBridge | undefined;
  query: Query;
  diagnostics: string;
  turn: ActiveTurn | undefined;
  /** 被中断那一轮的终态还没交回：此间的消息一律丢弃。 */
  stale: Deferred | undefined;
  dead: boolean;
  idle: unknown;
  ended: Promise<void>;
}

let sdk: Promise<typeof import('@anthropic-ai/claude-agent-sdk')> | undefined;
function loadSdk() {
  sdk ??= import('@anthropic-ai/claude-agent-sdk');
  return sdk;
}

/** 工具服务在建会话时定死，所以工具集（`tools`，这一轮要桥接的）变了也要换一个进程。 */
function configOf(turn: ProviderTurn, tools: readonly ProviderToolDescriptor[]): string {
  return JSON.stringify([
    tools.length === 0 ? null : toolSetDigest(tools),
    turn.cwd,
    turn.profile.command,
    turn.profile.model ?? null,
    turn.profile.effort ?? null,
    claudePermission(turn.access),
    claudeAsksHost(turn),
    turn.access?.extraDirs ?? [],
    turn.instructions ?? null,
  ]);
}

/**
 * SDK 选项：与 `claudeArgs` 的 `-p` 参数逐项对应，外加持久输入所需的几项。
 *
 * 越界询问档与自动档且本轮带申请端口时（{@link claudeAsksHost}），会弹窗的不再自动拒绝，改由本进程经
 * `canUseTool` 应答（`permissionPrompts: 'host'`，`sdk.d.ts` 2193 行；`canUseTool`，1736 行），
 * 再由宿主出卡。越界询问档仍是 `acceptEdits`：冒烟实测（`slices/p3-d.md` §2）它只放行工作区内编辑，
 * 工作区外的写入、经符号链接解析到工作区外的写入与越界命令都会来问，所以工作区内改文件不出卡。
 * 自动档仍是原生 `auto`：分类器拿不准的才来问（`slices/p3-e.md` §2）。
 *
 * 有工具服务（`bridge`）时挂上这一个服务并逐件放行它的工具；没有时两样都不设。**不设
 * `strictMcpConfig`**（X4，2026-12-05 用户裁决）：用户全局（`~/.claude.json`）与项目（`.mcp.json`）里
 * 配好的服务照常加载，与工具桥并存，它们的工具仍经 `canUseTool` 出卡。服务名撞了工具桥的
 * `topos_tools` 时，按 Claude Code 对 `--mcp-config` 传入项与磁盘配置的合并规则，以传入的工具桥为准
 * （据 CLI 的合并顺序推断，未在真机上构造同名冲突实测）。
 */
export function claudeSessionOptions(
  turn: ProviderTurn,
  env: Readonly<Record<string, string>>,
  resume: string | undefined,
  spawn: (options: SpawnOptions) => SpawnedProcess,
  canUseTool?: CanUseTool,
  bridge?: Pick<ClaudeToolBridge, 'server' | 'allowedTools'>,
): Options {
  const permissionMode = claudePermission(turn.access);
  const asks = canUseTool !== undefined && claudeAsksHost(turn);
  return {
    cwd: turn.cwd,
    pathToClaudeCodeExecutable: turn.profile.command,
    spawnClaudeCodeProcess: spawn,
    env: { ...providerEnvironment(env) },
    // `claude -p` 用的是完整的 Claude Code 系统提示；SDK 不给时是空提示。会话召唤了人格时原样附在后面。
    systemPrompt: {
      type: 'preset',
      preset: 'claude_code',
      ...(turn.instructions === undefined ? {} : { append: turn.instructions }),
    },
    permissionMode,
    ...(permissionMode === 'bypassPermissions' ? { allowDangerouslySkipPermissions: true } : {}),
    // 不经宿主询问时「会弹窗的一律自动拒绝」，见 `arguments.ts` 里 `--permission-prompts none` 的说明。
    ...(asks ? { permissionPrompts: 'host', canUseTool } : { permissionPrompts: 'none' }),
    includePartialMessages: true,
    ...(turn.access?.extraDirs?.length
      ? { additionalDirectories: [...turn.access.extraDirs] }
      : {}),
    ...(resume === undefined ? {} : { resume }),
    ...(turn.profile.model === undefined ? {} : { model: turn.profile.model }),
    ...(turn.profile.effort === undefined
      ? {}
      : { effort: turn.profile.effort as NonNullable<Options['effort']> }),
    ...(bridge === undefined
      ? {}
      : {
          mcpServers: { [TOOL_BRIDGE_SERVER]: bridge.server },
          allowedTools: [...bridge.allowedTools],
        }),
  };
}

function userMessage(prompt: string): SDKUserMessage {
  return { type: 'user', message: { role: 'user', content: prompt }, parent_tool_use_id: null };
}

export class ClaudeSessions {
  private readonly sessions = new Map<string, LiveSession>();
  private readonly timers: TaskOutputTimers;
  private generations = 0;

  public constructor(private readonly options: ClaudeSessionsOptions) {
    this.timers = options.timers ?? unrefTimers;
  }

  public async run(turn: ProviderTurn): Promise<ProviderResult> {
    if (turn.signal.aborted) {
      return { status: 'cancelled' };
    }
    const delivery = new EventDelivery(turn);
    const tools = await turnToolDescriptors(turn);
    let live = await this.acquire(turn, turn.sessionId, tools);
    let active = await this.attempt(live, turn, delivery, turn.sessionId, tools);
    if (this.resumeFailed(live, turn, active)) {
      delivery.emit({
        kind: 'observation',
        data: { type: 'continuity-fallback', reason: '原生会话恢复失败。' },
      });
      this.retire(live);
      live = await this.acquire(turn, undefined, tools);
      active = await this.attempt(live, turn, delivery, undefined, tools);
    }
    return this.settle(live, turn, active);
  }

  public async dispose(): Promise<void> {
    const all = [...this.sessions.values()];
    for (const live of all) {
      this.retire(live);
    }
    await Promise.allSettled(
      all.flatMap((live) => live.spawned.map(async (child) => (await child.launched)?.stop())),
    );
    await Promise.allSettled(all.map((live) => live.ended));
  }

  private async acquire(
    turn: ProviderTurn,
    resume: string | undefined,
    tools: readonly ProviderToolDescriptor[],
  ): Promise<LiveSession> {
    const key = turn.sessionKey ?? '';
    const pending = this.sessions.get(key);
    if (pending?.stale !== undefined && !(await this.drained(pending.stale))) {
      this.retire(pending);
    }
    const config = configOf(turn, tools);
    let live = this.sessions.get(key);
    if (live !== undefined && (live.dead || live.config !== config)) {
      this.retire(live);
      live = undefined;
    }
    live ??= await this.open(turn, key, config, resume, tools);
    this.disarm(live);
    return live;
  }

  private async open(
    turn: ProviderTurn,
    key: string,
    config: string,
    resume: string | undefined,
    tools: readonly ProviderToolDescriptor[],
  ): Promise<LiveSession> {
    const { query } = await loadSdk();
    const decoder = new TextDecoder();
    this.generations += 1;
    const live = {
      key,
      config,
      generation: this.generations,
      cwd: turn.cwd,
      executions: new ClaudeExecutions(),
      input: new InputQueue(),
      spawned: [] as SupervisedClaude[],
      channel: { available: true },
      bridge:
        turn.tools !== undefined && tools.length > 0
          ? claudeToolBridge(tools, turn.tools)
          : undefined,
      diagnostics: '',
      turn: undefined,
      stale: undefined,
      dead: false,
      idle: undefined,
    } as Omit<LiveSession, 'query' | 'ended'> as LiveSession;
    const spawn = (options: SpawnOptions): SpawnedProcess => {
      const child = spawnSupervisedClaude(
        {
          supervisor: this.options.supervisor,
          command: turn.profile.command,
          cwd: turn.cwd,
          stderr: (bytes) => {
            const text = decoder.decode(bytes, { stream: true });
            live.diagnostics = `${live.diagnostics}${text}`.slice(-DIAGNOSTICS_LIMIT);
            live.turn?.delivery.emit({ kind: 'observation', data: { stderr: text } });
          },
        },
        options,
      );
      live.spawned.push(child);
      return child;
    };
    const canUseTool: CanUseTool = (toolName, input, options) =>
      this.decide(live, toolName, input, options);
    live.query = query({
      prompt: live.input,
      options: claudeSessionOptions(turn, this.options.env, resume, spawn, canUseTool, live.bridge),
    });
    this.sessions.set(key, live);
    this.options.observer?.opened(live.query);
    live.ended = this.consume(live);
    return live;
  }

  private async attempt(
    live: LiveSession,
    turn: ProviderTurn,
    delivery: EventDelivery,
    resume: string | undefined,
    tools: readonly ProviderToolDescriptor[],
  ): Promise<ActiveTurn> {
    const active: ActiveTurn = {
      delivery,
      events: new ClaudeEvents(
        { ...(resume === undefined ? {} : { sessionId: resume }), signal: turn.signal },
        delivery,
        bridgedToolsOf(tools),
      ),
      output: new ClaudeTaskOutput({
        source: live.query,
        channel: live.channel,
        emit: (callId, text) => delivery.emit({ kind: 'tool', phase: 'progress', callId, text }),
        timers: this.timers,
      }),
      finished: deferred(),
      permission: turn.permission,
      messages: 0,
      resultSeen: false,
      steered: 0,
    };
    const prompt = turn.preparePrompt
      ? await turn.preparePrompt({ continuity: resume === undefined ? 'fresh' : 'unknown' })
      : turn.prompt;
    if (turn.signal.aborted || live.dead) {
      active.finished.resolve();
      return active;
    }
    live.diagnostics = '';
    live.turn = active;
    // 端口按轮取：常驻的工具服务从这一轮起把调用交给这一轮的端口；端口按取消结算的调用记给这一轮。
    if (live.bridge !== undefined && turn.tools !== undefined) {
      live.bridge.port = noteCancelled(turn.tools, active.events.portCancelled);
    }
    live.input.push(userMessage(prompt));
    const interrupt = (): void => this.interrupt(live, active);
    turn.signal.addEventListener('abort', interrupt, { once: true });
    const unbind = this.bindSteer(live, active, turn);
    try {
      await active.finished.promise;
    } finally {
      unbind();
      turn.signal.removeEventListener('abort', interrupt);
      active.output.stop();
      if (live.turn === active) {
        live.turn = undefined;
      }
    }
    return active;
  }

  /**
   * 插话（U08）：这一轮在跑期间把用户插的那一句推进同一份流式输入。Claude Code 在工具轮次之间把排着
   * 的用户消息并进正在跑的这一轮；来不及并入的（模型已经收尾）会接着跑成后一轮，由 {@link dispatch}
   * 按 `queued_turn_count` 把它们算进本轮。返回解绑函数。
   */
  private bindSteer(live: LiveSession, active: ActiveTurn, turn: ProviderTurn): () => void {
    return (
      turn.steer?.bind((text) => {
        const current = live.turn === active && !active.finished.settled && !live.dead;
        if (!current || turn.signal.aborted) {
          return Promise.resolve(false);
        }
        active.steered += 1;
        live.input.push(userMessage(text));
        return Promise.resolve(true);
      }) ?? (() => undefined)
    );
  }

  /** 只打本轮：不停进程；程序迟迟不交回终态就本地结算，迟到消息交给 `stale` 吞掉。 */
  private interrupt(live: LiveSession, active: ActiveTurn): void {
    active.output.stop();
    // 插过话的一轮被停：排着没跑的插话在原生进程里仍会接着跑（中断不撤排队），只能换进程，下一句续接。
    if (active.steered > 0) {
      void active.finished.promise.then(() => this.retire(live));
    }
    void live.query.interrupt().catch(() => undefined);
    const timer = this.timers.setTimeout(() => {
      if (!active.resultSeen && !live.dead) {
        live.stale ??= deferred();
      }
      active.finished.resolve();
    }, INTERRUPT_SETTLE_MS);
    void active.finished.promise.then(() => this.timers.clearTimeout(timer));
  }

  private async consume(live: LiveSession): Promise<void> {
    try {
      for await (const message of live.query) {
        this.dispatch(live, message);
      }
    } catch {
      // 进程退出或协议中断：当前回合按「结果未知」结算，原因取进程的错误输出尾部。
    }
    live.dead = true;
    this.options.observer?.closed(live.query);
    if (this.sessions.get(live.key) === live) {
      this.sessions.delete(live.key);
    }
    this.disarm(live);
    live.stale?.resolve();
    live.stale = undefined;
    live.turn?.finished.resolve();
  }

  /**
   * 原生权限询问：只认**这个会话当前这一代进程**里**正在跑的那一轮**。进程已退役或被换代、本轮已
   * 结束或正在吞被中断那一轮的迟到消息时一律拒绝、不出卡（交给 `askClaudePermission` 的无端口分支）。
   */
  private decide(
    live: LiveSession,
    toolName: string,
    input: Record<string, unknown>,
    options: Parameters<CanUseTool>[2],
  ): Promise<PermissionResult> {
    const active = live.turn;
    const current =
      !live.dead &&
      this.sessions.get(live.key) === live &&
      live.stale === undefined &&
      active !== undefined &&
      !active.finished.settled;
    return askClaudePermission(
      current ? active.permission : undefined,
      { toolName, input, options, cwd: live.cwd, generation: live.generation },
      live.executions,
    );
  }

  private dispatch(live: LiveSession, raw: unknown): void {
    this.options.observer?.message(live.query, raw);
    const value = record(raw);
    live.executions.observe(value);
    if (live.stale !== undefined) {
      if (value.type === 'result') {
        live.stale.resolve();
        live.stale = undefined;
      }
      return;
    }
    const active = live.turn;
    if (active === undefined || active.finished.settled) {
      return;
    }
    active.messages += 1;
    active.output.observe(value);
    // 插过话、而程序说后面还排着用户的话：那是来不及并入、接着跑的插话，这一个终态不结算本轮。
    if (value.type === 'result' && active.steered > 0 && Number(value.queued_turn_count) > 0) {
      return;
    }
    try {
      active.events.receive(raw);
    } catch (error) {
      active.parseError = errorText(error);
      active.finished.resolve();
      return;
    }
    if (value.type === 'result') {
      active.resultSeen = true;
      active.finished.resolve();
    }
  }

  /**
   * 续接失败的判据（实测，回执 `slices/p2-claude.md` S4）：带 `resume` 的进程在本轮**只**交出一条错误
   * 终态（没有 `system/init`、没有任何模型输出）随即退出；或者一条消息都没给就退出。两种情况下这一句
   * 都没被处理，新建原生会话再送一次不算重放。
   */
  private resumeFailed(live: LiveSession, turn: ProviderTurn, active: ActiveTurn): boolean {
    const onlyFailure =
      active.messages === 0 || (active.messages === 1 && active.events.terminal === 'failed');
    return (
      turn.sessionId !== undefined &&
      turn.canRebuildContext === true &&
      !turn.signal.aborted &&
      active.parseError === undefined &&
      onlyFailure &&
      (live.dead || active.resultSeen) &&
      live.spawned.every((child) => child.launchFailure === undefined)
    );
  }

  private async settle(
    live: LiveSession,
    turn: ProviderTurn,
    active: ActiveTurn,
  ): Promise<ProviderResult> {
    const { delivery, events } = active;
    const launchFailure = live.dead
      ? live.spawned.map((child) => child.launchFailure).find((one) => one !== undefined)
      : undefined;
    if (launchFailure !== undefined && !turn.signal.aborted) {
      // 平台拒绝（带拒绝码）原样交给任务执行分类，与每轮进程那条路一致。
      await delivery.flush().catch(() => undefined);
      throw launchFailure;
    }
    if (active.parseError !== undefined) {
      this.retire(live);
    }
    events.flushEstimate();
    let error = active.parseError ?? events.error;
    let status: ProviderResult['status'] =
      events.terminal === 'completed' && error === undefined ? 'completed' : 'failed';
    if (turn.signal.aborted) {
      status = 'cancelled';
    } else if (status === 'failed') {
      const exitCode = live.spawned.at(-1)?.exitCode ?? null;
      error = failureDetail(error, live.diagnostics, claudeFallbackFailure(exitCode));
    }
    if (!live.dead) {
      this.arm(live);
    }
    return settleClaude(delivery, events, status, error);
  }

  private drained(stale: Deferred): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = this.timers.setTimeout(() => resolve(false), STALE_DRAIN_MS);
      void stale.promise.then(() => {
        this.timers.clearTimeout(timer);
        resolve(true);
      });
    });
  }

  private arm(live: LiveSession): void {
    this.disarm(live);
    live.idle = this.timers.setTimeout(() => this.retire(live), CLAUDE_SESSION_IDLE_MS);
  }

  private disarm(live: LiveSession): void {
    if (live.idle !== undefined) {
      this.timers.clearTimeout(live.idle);
      live.idle = undefined;
    }
  }

  /** 关闭这一会话的 Query：SDK 先给程序 EOF，宽限后经启动桥停进程树。 */
  private retire(live: LiveSession): void {
    if (this.sessions.get(live.key) === live) {
      this.sessions.delete(live.key);
    }
    live.dead = true;
    this.options.observer?.closed(live.query);
    this.disarm(live);
    live.input.close();
    live.query.close();
  }
}
