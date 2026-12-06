export type {
  DuplexProcess,
  ProcessExit,
  ProcessLaunch,
  ProcessSupervisor,
} from '@topos/plugin-node-api';

export type ExternalProvider = 'codex' | 'claude';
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
 * 模型优先会话按引擎档位逐档给出（`engine/engines.ts` 的 `accessOfPermission`），
 * 不给即最宽只是历史缺省，本插件的执行链总会显式给出。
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
  /** 在同一执行连接内检查恢复状态后才装配本轮上下文。 */
  readonly preparePrompt?: (session: {
    readonly continuity: import('./context-packet.js').SessionContinuity;
    readonly sessionId?: string;
  }) => Promise<string>;
  readonly profile: AgentProfile;
  readonly cwd: string;
  readonly prompt: string;
  /**
   * 附加在执行方原生系统指令之后的人格正文（会话召唤的人格，原样，不加包装）。不给即只用原生的。
   * 只在新建原生会话时生效；人格变了由调用方作废原生会话（`engine-task.ts`）。
   */
  readonly instructions?: string;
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
  /**
   * 会话里其他插件贡献的工具（会话工具访问）。只有本插件认领的引擎会话才有；没有时不向本机程序
   * 挂任何工具服务，行为与此前相同。
   */
  readonly tools?: ProviderToolsPort;
  /**
   * 插话入口（U08）。常驻会话的适配器在这一轮真正跑起来之后 `bind` 一个投递函数、收场时解绑；
   * 用户在这一轮进行中插话即经它交给本机程序。没有它、或这一刻没绑上，插话由平台退回排队。
   */
  readonly steer?: ProviderSteerPort;
}

/** 见 {@link ProviderTurn.steer}。`deliver` 答 `true` 即本机程序已收下这一句。 */
export interface ProviderSteerPort {
  bind(deliver: (text: string) => Promise<boolean>): () => void;
}

/** 一件可桥接给本机程序的工具：字段取自平台端口给的那一份，原样。 */
export type ProviderToolDescriptor = import('@topos/plugin-node-api').PluginSessionToolDescriptor;

/** MCP 工具结果里本插件用到的两种内容：文字与图像（`data` 是 base64）。 */
export type ProviderToolContent =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image'; readonly data: string; readonly mimeType: string };

/** MCP 工具结果的形状（`CallToolResult` 里本插件用到的两格）。 */
export interface ProviderToolResult {
  readonly content: readonly ProviderToolContent[];
  readonly isError: boolean;
  /**
   * 端口给出的结局是取消（工具自报取消、或被撤回）。不交给程序：适配器据它把引擎会话里那一行
   * 收成已取消（`providers/tool-bridge.ts` 的 `noteCancelled`）。
   */
  readonly cancelled?: true;
}

export interface ProviderToolsPort {
  /** 这一轮可见的工具。平台装配失败时拒绝；无人值守的一句给空表。 */
  descriptors(): Promise<readonly ProviderToolDescriptor[]>;
  /**
   * 调用一件工具；审批由平台出卡并等待。`callId` 填**本机程序这次调用的原生标识**，与适配器为
   * 同一次调用发出的 {@link ProviderEvent} 工具事件的 `callId` 相同——端口按轮次补成工具行标识，
   * 审批卡据此对上那一行。被拒、取消、工具失败都不拒绝，一律是 `isError` 的结果。
   */
  invoke(
    name: string,
    input: unknown,
    options: { readonly callId: string; readonly signal: AbortSignal },
  ): Promise<ProviderToolResult>;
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
   * 申请一次（卡上是「允许一次」、目标稳定时加「本次任务期间」，与「取消审批」；答复的 `scope`
   * 说明放行范围）。`signal` 中止即撤回卡片、以 cancelled 结算；端口已失效、归属已失或形状不合法时
   * 抛错，调用方按拒绝处理。
   */
  ask(
    request: ProviderPermissionRequest,
    signal: AbortSignal,
  ): Promise<import('@topos/plugin-node-api').PluginPermissionAnswer>;
  /**
   * 执行方在本轮里向用户提问（E5），出平台现成的提问卡。`signal` 中止即收卡、以 cancelled 结算；
   * 插件收场后同样以 cancelled 结算。端口失效或归属已失时抛错，调用方按「没有提问通道」处理。
   */
  question(
    request: import('@topos/core').InputRequest,
    signal: AbortSignal,
  ): Promise<import('@topos/plugin-node-api').PluginSessionAnswer>;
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
  /** 用量上限的重置时刻（毫秒）；只在 `cause === 'usage-limit'` 且程序报了时刻时出现。 */
  readonly resetsAt?: number;
}

export interface ProviderAdapter {
  readonly preparesSession?: boolean;
  /**
   * 这一档案的轮次是否由适配器常驻持有（跨轮次保留原生进程与会话）。持有时任务执行给轮次带上
   * {@link ProviderTurn.sessionKey}。
   */
  readonly persistentSession?: (profile: AgentProfile) => boolean;
  run(turn: ProviderTurn): Promise<ProviderResult>;
  /** 运行时收场：关闭常驻的原生会话并确认进程退出。 */
  dispose?(): Promise<void>;
}
