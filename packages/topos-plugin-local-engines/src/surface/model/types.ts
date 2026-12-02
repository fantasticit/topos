/** 引擎的合成档案（界面只读，不配置）。 */
export interface ExternalProfile {
  readonly id: string;
  readonly name: string;
  readonly provider: 'codex' | 'claude';
  readonly command: string;
  readonly enabled: boolean;
  readonly model?: string;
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
  /** 这条结论是什么时候得出的；老的后台不回这一格时界面只摆状态。 */
  readonly checkedAt?: number;
}

/** 一条落了盘的检查结论：`Availability` 加上它说的是哪个档案。 */
export interface ExternalCheck extends Availability {
  readonly profileId: string;
}

/** 两款引擎的合成档案与各自已落盘的检查结论，一次取回。 */
export interface ExternalAgentCatalog {
  readonly profiles: readonly ExternalProfile[];
  readonly checks: readonly ExternalCheck[];
}

export interface ContextMeasurement {
  readonly value: number;
  readonly source: 'provider' | 'configuration' | 'estimate';
  readonly precision: 'reported' | 'estimated';
  readonly at: number;
  readonly instructionId: string;
  readonly generation: number;
}
export interface ExternalObservation {
  readonly version: number;
  readonly generation: number;
  readonly instructionId: string;
  readonly phase: string;
  readonly health: 'connected' | 'unknown' | 'disconnected';
  readonly lastActivityAt: number;
  readonly reportedModel?: string;
  readonly latestInput?: ContextMeasurement;
  readonly contextUsed?: ContextMeasurement;
  readonly capacity?: ContextMeasurement;
  readonly sent?: { readonly characters: number; readonly bytes: number };
}
export interface ExternalTurnView {
  readonly directory?: { readonly cwd: string; readonly project: string };
  readonly observation?: ExternalObservation;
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
  readonly observation?: ExternalObservation;
  readonly lastInstruction?: { readonly id: string; readonly text: string; readonly at: number };
  readonly deliveryBlocked?: boolean;
  readonly turns?: readonly ExternalTurnView[];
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
  };
  readonly queue: readonly { readonly id: string; readonly text: string; readonly at: number }[];
}
export interface ExternalLog {
  readonly seq: number;
  readonly event: {
    readonly kind: string;
    readonly at?: number;
    readonly text?: string;
    readonly data?: unknown;
    readonly blob?: unknown;
  };
}
/** 本插件界面取数的口子（`data/port.ts`）。 */
export interface LocalEnginesPort {
  readonly scopeId?: string;
  connected?(): boolean;
  list(): Promise<ExternalAgentCatalog>;
  check(id: string): Promise<Availability>;
  /** 授权列模型与检查用的那份进程请求；平台没交进程授权口时缺席。 */
  authorize?(profile: Pick<ExternalProfile, 'id' | 'provider' | 'command'>): Promise<boolean>;
  /** 本插件的任务一变就回调（订本插件的任务变化主题）。 */
  watch?(changed: () => void): () => void;
  inspect(sessionId: string, taskId: string): Promise<ExternalTaskView>;
  input(sessionId: string, taskId: string, instructionId: string): Promise<string>;
  tasks(sessionId: string): Promise<readonly ExternalTaskView[]>;
  logs(sessionId: string, taskId: string, after?: number): Promise<readonly ExternalLog[]>;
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
