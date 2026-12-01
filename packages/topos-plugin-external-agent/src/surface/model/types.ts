export interface ExternalProfile {
  readonly id: string;
  readonly name: string;
  readonly provider: 'codex' | 'claude' | 'gemini' | 'antigravity';
  readonly command: string;
  readonly enabled: boolean;
  readonly model?: string;
}
export interface ExternalSelection {
  readonly agent: string;
  readonly project: string;
}
export interface ExternalBinding extends ExternalSelection {
  readonly sessionId: string;
  readonly taskId?: string;
  /** 只有模型优先绑定（从模型菜单选了引擎行）的会话才有；界面只看在不在。 */
  readonly engineModel?: Readonly<Record<string, unknown>>;
}
export interface Availability {
  readonly evidence?: 'execution';
  readonly successfulAt?: number;
  readonly state:
    | 'not-installed'
    | 'permission-required'
    | 'check-failed'
    | 'incompatible'
    | 'not-authenticated'
    | 'auth-unknown'
    | 'ready';
  /** 结论的真实类别（协议字段，不上屏）；同一状态下按它区分恢复动作。 */
  readonly cause?: import('../../failure-cause.js').FailureCause;
  readonly version?: string;
  readonly detail?: string;
  readonly guide?: string;
  /**
   * 这条结论是什么时候得出的。
   *
   * **可选是为了兼容旧版宿主**：老的后台不回这一格，界面这边就只摆状态、不摆时刻，
   * 而不是摆一个 `1970`。
   */
  readonly checkedAt?: number;
}

/** 一条落了盘的检查结论：`Availability` 加上它说的是哪个档案。 */
export interface ExternalCheck extends Availability {
  readonly profileId: string;
}

/**
 * 配置页要的两样东西，一次取回。
 *
 * 档案是**配置**，结论是**观测**——两者住在同一份文档里但不是一回事，所以分成两格，
 * 而不是把结论塞进档案对象。
 */
export interface ExternalAgentCatalog {
  readonly incrementalContext?: boolean;
  readonly continuation?: import('./monitor.js').ContextPolicy;
  readonly profiles: readonly ExternalProfile[];
  readonly checks: readonly ExternalCheck[];
}
export interface ExternalTurnView {
  readonly directory?: { readonly cwd: string; readonly project: string };
  readonly observation?: import('./monitor.js').ExternalObservation;
  readonly summaryId?: string;
  readonly delivery?: { readonly status: string };
  readonly contextPacket?: {
    readonly mode: string;
    readonly messageIds: readonly string[];
    readonly completeIds: readonly string[];
    readonly omittedIds: readonly string[];
    readonly omittedCount?: number;
    readonly truncatedIds: readonly string[];
  };
  readonly id: string;
  readonly text: string;
  readonly at: number;
  readonly status: string;
  readonly finishedAt?: number;
  readonly usage?: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cachedInputTokens: number;
    readonly cacheWriteInputTokens: number;
  };
}
export interface ExternalTaskView {
  readonly previousDirectory?: { readonly cwd: string; readonly project: string };
  readonly observation?: import('./monitor.js').ExternalObservation;
  readonly lastInstruction?: { readonly id: string; readonly text: string; readonly at: number };
  readonly deliveryBlocked?: boolean;
  readonly handoffsPaused?: boolean;
  readonly continuationPaused?: boolean;
  readonly handoffs?: readonly {
    readonly id: string;
    readonly status: string;
    readonly error?: string;
    readonly targets: readonly string[];
  }[];
  readonly continuations?: readonly {
    readonly id: string;
    readonly at: number;
    readonly status: string;
    readonly sourceGeneration: number;
    readonly error?: string;
    readonly usage?: ExternalTurnView['usage'];
  }[];
  /**
   * **这条任务挂在哪位成员名下**（团队派活那条路才有；`@` 出来的那次缺席）。
   *
   * 与 `profile.name` 是两个问题：那一格是**产品名**（`Claude Code`），这一格是**团里的
   * 哪个位置**（`复核` / `勘察`）。缺了它，同一个产品上并行跑着的两位成员在转录里是
   * 同一个人——实测团长会话里 9195 条成员执行帧，每一条只说得出 `agent: "Claude Code"`。
   */
  readonly member?: string;
  readonly turns?: readonly ExternalTurnView[];
  readonly delivery?: 'conversation';
  readonly lastSubmittedAt?: number;
  readonly createdAt?: number;
  readonly id: string;
  readonly sessionId: string;
  readonly ownerSessionId: string;
  readonly profile: ExternalProfile;
  readonly task: string;
  readonly status: string;
  readonly revision: number;
  readonly error?: string;
  /** 最近一轮失败的结构化类别；界面据此选恢复提示，类别值本身不上屏。 */
  readonly failureCause?: import('../../failure-cause.js').FailureCause;
  readonly providerSessionId?: string;
  readonly directory: {
    readonly isolated?: boolean;
    readonly project: string;
    readonly cwd: string;
    readonly git?: {
      readonly head: string;
      readonly taskBranch: string;
      readonly targetBranch?: string;
      readonly worktree: string;
      readonly repository: string;
    };
  };
  readonly queue: readonly { readonly id: string; readonly text: string; readonly at: number }[];
}
export interface ExternalLog {
  readonly seq: number;
  readonly event: {
    readonly kind: string;
    /** 事件发生的时刻。宿主原样交出任务事件，这一格一直都在，只是此前没有声明。 */
    readonly at?: number;
    readonly text?: string;
    readonly data?: unknown;
    readonly blob?: unknown;
  };
}
export interface ExternalDiff {
  readonly fingerprint: string;
  readonly targetHead: string;
  readonly targetBranch?: string;
  readonly cleanTarget: boolean;
  readonly availableBranches?: readonly string[];
  readonly detachedTarget?: boolean;
  readonly patch: string;
  readonly truncated: boolean;
  readonly files: readonly {
    readonly path: string;
    readonly status: string;
    readonly binary: boolean;
    readonly bytes: number;
  }[];
}
export interface ExternalAgentPort {
  watchCatalog?(changed: () => void): () => void;
  setIncrementalContext?(enabled: boolean): Promise<void>;
  readonly scopeId?: string;
  connected?(): boolean;
  inspect?(sessionId: string, taskId: string): Promise<ExternalTaskView>;
  monitor?(
    query?: import('./monitor.js').MonitorQuery,
  ): Promise<import('./monitor.js').MonitorSnapshot>;
  watchWorkspace?(changed: () => void, disconnected: () => void): () => void;
  setContextPolicy?(policy: import('./monitor.js').ContextPolicy): Promise<void>;
  pauseHandoffs?(sessionId: string, taskId: string, paused: boolean): Promise<void>;
  pauseContinuation?(sessionId: string, taskId: string, paused: boolean): Promise<void>;
  resumePending?(sessionId: string, taskId: string, instructionId: string): Promise<void>;
  watch?(sessionId: string, changed: () => void): () => void;
  input?(sessionId: string, taskId: string, instructionId: string): Promise<string>;
  list(): Promise<ExternalAgentCatalog>;
  upsert(profile: ExternalProfile): Promise<void>;
  remove(id: string): Promise<void>;
  check(id: string): Promise<Availability>;
  /** `both`：检查与运行两份授权各自独立失效，重新授权时一次确认两份。 */
  authorize?(profile: ExternalProfile, purpose: 'check' | 'run' | 'both'): Promise<boolean>;
  binding(sessionId: string): Promise<ExternalBinding | null>;
  tasks(sessionId: string): Promise<readonly ExternalTaskView[]>;
  logs(sessionId: string, taskId: string, after?: number): Promise<readonly ExternalLog[]>;
  diff(sessionId: string, taskId: string, targetBranch?: string): Promise<ExternalDiff>;
  merge(
    sessionId: string,
    taskId: string,
    fingerprint: string,
    targetBranch?: string,
  ): Promise<{ conflict: boolean }>;
  cancel(sessionId: string, taskId: string): Promise<void>;
}
export const AVAILABILITY_LABELS: Readonly<Record<Availability['state'], string>> = {
  'not-installed': '未找到程序',
  'permission-required': '需要程序授权',
  'check-failed': '检查失败',
  incompatible: '版本不兼容',
  'not-authenticated': '尚未登录',
  'auth-unknown': '认证状态未知',
  ready: '可用',
};
export const TASK_STATUS_LABELS: Readonly<Record<string, string>> = {
  'awaiting-authorization': '等待授权',
  queued: '排队中',
  running: '执行中',
  completed: '已完成',
  failed: '执行失败',
  cancelled: '已停止',
  interrupted: '执行中断',
};

export const EXTERNAL_PROVIDER_NAMES = {
  codex: 'Codex',
  claude: 'Claude Code',
  gemini: 'Gemini CLI',
  antigravity: 'Antigravity CLI',
} as const;
export const EXTERNAL_PROVIDER_GUIDES = {
  codex: 'https://developers.openai.com/codex/cli',
  claude: 'https://code.claude.com/docs/en/quickstart',
  gemini: 'https://geminicli.com/docs/get-started/authentication/',
  antigravity: 'https://antigravity.google/docs/cli/install/',
} as const;
