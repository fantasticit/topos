export interface ExternalProfile {
  readonly id: string;
  readonly name: string;
  readonly provider: 'codex' | 'claude' | 'gemini';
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
}
export interface Availability {
  readonly state: 'not-installed' | 'incompatible' | 'not-authenticated' | 'auth-unknown' | 'ready';
  readonly version?: string;
  readonly detail?: string;
  readonly guide?: string;
}
export interface ExternalTurnView {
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
  readonly providerSessionId?: string;
  readonly directory: {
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
  browseDirectories?(path?: string): Promise<import('@/shared/lib/recipient.js').DirectoryListing>;
  watch?(sessionId: string, changed: () => void): () => void;
  input?(sessionId: string, taskId: string, instructionId: string): Promise<string>;
  list(): Promise<readonly ExternalProfile[]>;
  upsert(profile: ExternalProfile): Promise<void>;
  remove(id: string): Promise<void>;
  check(id: string): Promise<Availability>;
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
} as const;
export const EXTERNAL_PROVIDER_GUIDES = {
  codex: 'https://developers.openai.com/codex/cli',
  claude: 'https://code.claude.com/docs/en/quickstart',
  gemini: 'https://geminicli.com/docs/get-started/authentication/',
} as const;
