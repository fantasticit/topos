export type {
  DuplexProcess,
  ProcessExit,
  ProcessLaunch,
  ProcessSupervisor,
} from '@topos/plugin-node-api';

export type ExternalProvider = 'codex' | 'claude' | 'gemini' | 'antigravity';
export interface AgentProfile {
  readonly id: string;
  readonly name: string;
  readonly provider: ExternalProvider;
  readonly enabled: boolean;
  readonly command: string;
  readonly model?: string;
  /**
   * 思考档位。**没写就一个参数都不加**——传一个空值等于替用户做主，而命令行自己那份
   * 配置才是他此前设好的东西。
   */
  readonly effort?: string;
}

/**
 * **这一轮在本机能做到什么份上。**
 *
 * 两条消费路径的默认恰好相反，而两者都对：
 *
 *  - **对话里被 @ 出来的外部 Agent**：用户刚刚亲手点过那次授权（`authorization.ts`），
 *    档位一律最宽。这条路**不给这一格**，于是三家的参数与从前逐字相同。
 *  - **团队里的一位成员**：派活的是团长（一个模型），不是人。它的边界由用户事先在成员
 *    档案里定死，只读的成员必须真的只读。
 *
 * 少了这一格，把成员执行改成走本插件就等于**把每一位只读成员静默提升成完全放行**，
 * 而屏幕上不会有任何一处说得出来。
 */
export interface ExternalAccess {
  /**
   * 三档，与三家命令行自己的档位一一对应：
   * 只读 / 可以改工作目录里的东西 / 完全交出这台机器。
   */
  readonly level: 'read-only' | 'workspace-write' | 'full';
  /**
   * 「自动」档（模型优先会话的 `native-auto`）：在 `workspace-write` 之上，越界请求交给本机程序
   * **自带的**自动审查（Codex `approvalsReviewer: auto_review`，Claude Code `--permission-mode
   * auto`）。只在 `workspace-write` 档上有意义；需要人确认的请求在 P1 一律被拒。
   */
  readonly nativeReview?: true;
  /**
   * 工作目录之外还够得着哪些目录。
   *
   * 一份清单而不是一个目录，是实测逼出来的：一次任务同时要读一个代码仓与一份放在别处的
   * 输入文件，成员两个都够不着，四个工作项全部卡在第一步。
   */
  readonly extraDirs?: readonly string[];
  /** 受限工作目录任务经用户授权，可以访问网络。 */
  readonly allowNetwork?: boolean;
}

export type ProviderEvent =
  | { readonly kind: 'session'; readonly sessionId: string }
  | {
      readonly kind: 'text';
      readonly text: string;
      readonly messageId?: string;
      readonly done?: boolean;
    }
  /** 适配器已定形的工具、公开思考与本轮用量（`providers/engine-events.ts`）。 */
  | import('./providers/engine-events.js').ProviderToolEvent
  | import('./providers/engine-events.js').ProviderThinkingEvent
  | import('./providers/engine-events.js').ProviderUsageEvent
  /** 认不出、或尚未定形的原生事件；历史任务日志里的工具与思考也是这一类。 */
  | { readonly kind: 'observation'; readonly data: unknown }
  /** `cause` 是程序自己报出的类别（例如登录失效）；说不准即缺席，不从文案里猜。 */
  | {
      readonly kind: 'error';
      readonly message: string;
      readonly cause?: import('./failure-cause.js').FailureCause;
    }
  | { readonly kind: 'terminal'; readonly status: 'completed' | 'failed' | 'cancelled' };

export interface ProviderTurn {
  /** 调用方确认能从持久记录重建上下文时，才允许恢复失败后新建会话。 */
  readonly canRebuildContext?: boolean;
  readonly purpose?: 'summary' | 'summary-repair';
  readonly bridge?: import('./message-tools.js').MessageBridge;
  /** 在同一执行连接内检查恢复状态后才装配本轮上下文。 */
  readonly preparePrompt?: (session: {
    readonly continuity: import('./context-packet.js').SessionContinuity;
    readonly sessionId?: string;
  }) => Promise<string>;
  readonly profile: AgentProfile;
  readonly cwd: string;
  readonly prompt: string;
  readonly sessionId?: string;
  /**
   * 持有会话的适配器（{@link ProviderAdapter.persistentSession}）据它把同一会话的轮次送进同一个常驻
   * 原生会话：取外部任务标识（引擎会话一会话一任务）。原生会话标识仍只记在任务上（`sessionId`）。
   */
  readonly sessionKey?: string;
  readonly signal: AbortSignal;
  readonly emit: (event: ProviderEvent) => Promise<void>;
  /** 见 {@link ExternalAccess}。**不给即完全放行**，那是外部 Agent 那条路的既有行为。 */
  readonly access?: ExternalAccess;
  /**
   * 执行方经平台申请越界权限的端口（P3）。只有本插件认领的引擎会话才有；没有时本机程序的
   * 越界请求照旧一律自动拒绝。
   */
  readonly permission?: ProviderPermissionPort;
}

/** 执行方交来的申请：请求方身份与沙箱档由端口按会话与任务补上，执行方不自报。 */
export type ProviderPermissionRequest = Omit<
  import('@topos/plugin-node-api').PluginPermissionRequest,
  'requester' | 'sandboxMode'
>;

export interface ProviderPermissionPort {
  /** 平台此刻是否仍认这条会话归本插件；不归就不该再来问。 */
  owned(): boolean;
  /**
   * 申请一次（只出「允许一次」与「取消审批」）。`signal` 中止即撤回卡片、以 cancelled 结算；
   * 端口已失效、归属已失或形状不合法时抛错，调用方按拒绝处理。
   */
  ask(
    request: ProviderPermissionRequest,
    signal: AbortSignal,
  ): Promise<import('@topos/plugin-node-api').PluginPermissionAnswer>;
}

export interface ProviderUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheWriteInputTokens: number;
}

export interface ProviderResult {
  readonly usage?: ProviderUsage;
  readonly status: 'completed' | 'failed' | 'cancelled';
  readonly sessionId?: string;
  readonly error?: string;
  /** 失败的结构化类别；与 `error` 那句话并存，界面按它选恢复动作。 */
  readonly cause?: import('./failure-cause.js').FailureCause;
}

export interface ProviderAdapter {
  readonly summaryIsolation?: 'no-tools' | 'read-only';
  readonly preparesSession?: boolean;
  /**
   * 这一档案的轮次是否由适配器常驻持有（跨轮次保留原生进程与会话）。持有时任务执行给轮次带上
   * {@link ProviderTurn.sessionKey}，且不开每轮消息桥：桥令牌按进程环境下发，常驻进程无法逐轮换令牌。
   */
  readonly persistentSession?: (profile: AgentProfile) => boolean;
  run(turn: ProviderTurn): Promise<ProviderResult>;
  /** 运行时收场：关闭常驻的原生会话并确认进程退出。 */
  dispose?(): Promise<void>;
}
